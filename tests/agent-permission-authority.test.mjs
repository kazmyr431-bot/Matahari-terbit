import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  accessLevelForPercent, createAgentAuthorityProfile, evaluateAgentAuthority,
  SqliteAgentAuthorityStore, AgentAuthorityConflictError,
} from "../src/security/agent-permission-authority.ts";

const now = "2026-12-27T12:00:00.000Z";
const owner = { authenticated: true, ownerId: "owner-A", sessionId: "session-A" };
const otherOwner = { authenticated: true, ownerId: "owner-B", sessionId: "session-B" };
const request = (overrides = {}) => ({
  schemaVersion: 1, requestId: "req-1", agentId: "agent-A", projectId: "project-A",
  resourceId: "workspace-A", permission: "workspace:read", now, ...overrides,
});
async function databasePath(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-agent-authority-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  return join(directory, "authority.sqlite");
}
const profile = (accessPercent = 10) => createAgentAuthorityProfile({
  agentId: "agent-A", accessPercent, projectIds: ["project-A"],
});

test("maps every integer percentage deterministically to the documented range", () => {
  for (let value = 0; value <= 100; value += 1) {
    assert.equal(accessLevelForPercent(value), value <= 19 ? "minimal"
      : value <= 39 ? "limited" : value <= 59 ? "standard"
      : value <= 79 ? "expanded" : value <= 99 ? "autonomous" : "owner_delegated");
    assert.equal(profile(value).accessPercent, value);
  }
  for (const value of [-1, 101, 1.5, NaN]) assert.throws(() => accessLevelForPercent(value), RangeError);
});

test("0 percent is a hard no-execution state, even with an explicit grant", () => {
  const p = { ...profile(0), grants: [{
    permission: "workspace:read", resourceId: "*", grantedBy: "owner", grantedAt: now,
  }] };
  assert.equal(evaluateAgentAuthority(p, request()).decision, "deny");
});

test("percentage tiers preserve granular denies and sensitive approval gates", () => {
  assert.equal(evaluateAgentAuthority(profile(50), request({ permission: "workspace:execute" })).decision, "allow");
  assert.equal(evaluateAgentAuthority(profile(100), request({ permission: "agents:manage" })).reason, "owner_or_platform_boundary");
  const p = { ...profile(95), deniedPermissions: ["workspace:read"] };
  assert.equal(evaluateAgentAuthority(p, request()).reason, "explicitly_denied");
});

test("durable owner policy survives close and reopen", async (t) => {
  const path = await databasePath(t);
  const first = new SqliteAgentAuthorityStore(path);
  const created = first.create(owner, profile(42), now);
  assert.equal(created.revision, 1);
  first.close();
  const reopened = new SqliteAgentAuthorityStore(path);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.get(owner, "agent-A"), created);
});

test("owner identity scopes profile reads and writes", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteAgentAuthorityStore(path);
  t.after(() => store.close());
  store.create(owner, profile(), now);
  assert.equal(store.get(otherOwner, "agent-A"), undefined);
  assert.throws(() => store.setAccessPercent(otherOwner, "agent-A", 100, 1, now), AgentAuthorityConflictError);
  assert.throws(() => store.get({ authenticated: false, ownerId: "owner-A", sessionId: "session-A" }, "agent-A"), /verified owner/);
});

test("authority updates use compare-and-swap revisions and persist numeric level", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteAgentAuthorityStore(path);
  t.after(() => store.close());
  store.create(owner, profile(10), now);
  const changed = store.setAccessPercent(owner, "agent-A", 100, 1, "2026-12-27T12:01:00.000Z");
  assert.equal(changed.profile.accessPercent, 100);
  assert.equal(changed.profile.accessLevel, "owner_delegated");
  assert.equal(changed.revision, 2);
  assert.throws(() => store.setAccessPercent(owner, "agent-A", 70, 1, now), AgentAuthorityConflictError);
});

test("grant, revoke and explicit deny are atomic, versioned owner actions", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteAgentAuthorityStore(path);
  t.after(() => store.close());
  store.create(owner, profile(10), now);
  const grant = {
    permission: "workspace:execute", resourceId: "workspace-A", grantedBy: "owner",
    grantedAt: now, expiresAt: "2026-12-28T12:00:00.000Z",
  };
  const granted = store.grant(owner, "agent-A", grant, 1, now);
  assert.equal(evaluateAgentAuthority(granted.profile, request({ permission: "workspace:execute" })).decision, "allow");
  const denied = store.setDenied(owner, "agent-A", "workspace:execute", true, 2, now);
  assert.equal(evaluateAgentAuthority(denied.profile, request({ permission: "workspace:execute" })).reason, "explicitly_denied");
  const revoked = store.revoke(owner, "agent-A", "workspace:execute", "workspace-A", 3, now);
  assert.equal(revoked.profile.grants.length, 0);
  assert.equal(revoked.revision, 4);
  assert.deepEqual(store.listAudit(owner, "agent-A").map(event => event.action), [
    "permission.revoked", "permission.denied", "permission.granted", "profile.created",
  ]);
});

test("policy audit rows reject update and delete", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteAgentAuthorityStore(path);
  store.create(owner, profile(), now);
  store.close();
  const db = new Database(path);
  assert.throws(() => db.prepare("UPDATE agent_policy_audit SET action = 'tampered'").run(), /append-only/);
  assert.throws(() => db.prepare("DELETE FROM agent_policy_audit").run(), /append-only/);
  db.close();
});

test("rejects volatile in-memory storage and malformed owner context", () => {
  assert.throws(() => new SqliteAgentAuthorityStore(":memory:"), /file path/);
  assert.throws(() => createAgentAuthorityProfile({ agentId: "agent-A", accessPercent: 101, projectIds: ["project-A"] }), RangeError);
});
