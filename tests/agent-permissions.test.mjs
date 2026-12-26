import test from "node:test";
import assert from "node:assert/strict";
import { createAgentPermissionProfile, evaluateAgentPermission } from "../src/security/agent-permissions.ts";

const now = "2026-12-27T12:00:00.000Z";
const request = (overrides = {}) => ({
  schemaVersion: 1, requestId: "req-1", agentId: "agent-A", projectId: "project-A",
  resourceId: "workspace-A", permission: "workspace:read", now, ...overrides,
});
const profile = (accessLevel = "minimal", overrides = {}) => ({
  ...createAgentPermissionProfile({ agentId: "agent-A", accessLevel, projectIds: ["project-A"] }),
  ...overrides,
});

test("levels range from minimal to owner-delegated without granting owner authority", () => {
  assert.equal(evaluateAgentPermission(profile("minimal"), request()).decision, "allow");
  assert.equal(evaluateAgentPermission(profile("minimal"), request({ permission: "workspace:execute" })).reason, "permission_not_granted");
  assert.equal(evaluateAgentPermission(profile("standard"), request({ permission: "workspace:execute" })).decision, "allow");
  assert.equal(evaluateAgentPermission(profile("owner_delegated"), request({
    permission: "social:publish", ownerApproval: { approvalId: "ap-1", requestId: "req-1", approvedBy: "owner", approvedAt: now },
  })).decision, "allow");
  for (const permission of ["phone:settings.write","agents:manage","secrets:use","audit:read"]) {
    assert.equal(evaluateAgentPermission(profile("owner_delegated"), request({ permission })).reason, "owner_or_platform_boundary");
  }
});
test("owner grants are resource-scoped", () => {
  const p = profile("minimal", { grants: [{ permission: "workspace:execute", resourceId: "workspace-A", grantedBy: "owner", grantedAt: now }] });
  assert.equal(evaluateAgentPermission(p, request({ permission: "workspace:execute" })).decision, "allow");
  assert.equal(evaluateAgentPermission(p, request({ permission: "workspace:execute", resourceId: "workspace-B" })).reason, "permission_not_granted");
});
test("explicit deny overrides level and owner grant", () => {
  const p = profile("owner_delegated", {
    deniedPermissions: ["workspace:write"],
    grants: [{ permission: "workspace:write", resourceId: "*", grantedBy: "owner", grantedAt: now }],
  });
  assert.equal(evaluateAgentPermission(p, request({ permission: "workspace:write" })).reason, "explicitly_denied");
});
test("expired owner grants are rejected", () => {
  const p = profile("minimal", { grants: [{
    permission: "workspace:execute", resourceId: "workspace-A", grantedBy: "owner",
    grantedAt: "2026-12-27T10:00:00.000Z", expiresAt: "2026-12-27T11:00:00.000Z",
  }] });
  assert.equal(evaluateAgentPermission(p, request({ permission: "workspace:execute" })).reason, "grant_expired");
});
test("future-dated owner grants are not active before their grant time", () => {
  const p = profile("minimal", { grants: [{
    permission: "workspace:execute", resourceId: "workspace-A", grantedBy: "owner",
    grantedAt: "2026-12-27T13:00:00.000Z",
  }] });
  assert.equal(evaluateAgentPermission(p, request({ permission: "workspace:execute" })).reason, "permission_not_granted");
});
test("Android device access needs an independent OS permission", () => {
  assert.equal(evaluateAgentPermission(profile("autonomous"), request({ permission: "phone:contacts.read" })).reason, "device_permission_missing");
  const p = profile("autonomous", { devicePermissions: { "phone:contacts.read": true } });
  assert.equal(evaluateAgentPermission(p, request({ permission: "phone:contacts.read" })).decision, "allow");
});
test("sensitive actions need exact request-bound owner approval", () => {
  const p = profile("autonomous", { devicePermissions: { "phone:sms.send": true } });
  assert.equal(evaluateAgentPermission(p, request({ permission: "phone:sms.send" })).reason, "owner_approval_required");
  assert.equal(evaluateAgentPermission(p, request({
    permission: "phone:sms.send",
    ownerApproval: { approvalId: "ap-1", requestId: "other", approvedBy: "owner", approvedAt: now },
  })).reason, "owner_approval_mismatch");
  assert.equal(evaluateAgentPermission(p, request({
    permission: "phone:sms.send",
    ownerApproval: { approvalId: "ap-1", requestId: "req-1", approvedBy: "owner", approvedAt: now },
  })).decision, "allow");
});
test("agent and project isolation hold at every level", () => {
  const p = profile("owner_delegated");
  assert.equal(evaluateAgentPermission(p, request({ agentId: "agent-B" })).reason, "agent_mismatch");
  assert.equal(evaluateAgentPermission(p, request({ projectId: "project-B" })).reason, "project_out_of_scope");
});
test("malformed profiles and requests fail closed", () => {
  assert.equal(evaluateAgentPermission({ ...profile(), version: 0 }, request()).reason, "profile_not_found");
  assert.equal(evaluateAgentPermission(profile(), request({ permission: "root:all" })).reason, "invalid_request");
});
test("new agents default to minimal", () => {
  assert.equal(createAgentPermissionProfile({ agentId: "new-agent", projectIds: ["project-new"] }).accessLevel, "minimal");
  assert.throws(() => createAgentPermissionProfile({ agentId: "", projectIds: [] }), /required/);
});
