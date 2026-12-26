import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteWorkerRegistryStore, DEFAULT_WORKER_RESTART_POLICY } from "../src/storage/worker-registry-store.ts";

const t0 = "2026-12-27T10:00:00.000Z";
const plus = (ms) => new Date(Date.parse(t0) + ms).toISOString();
const config = { ...DEFAULT_WORKER_RESTART_POLICY, baseDelayMs: 1_000, maxDelayMs: 4_000, maxAttempts: 2, windowMs: 20_000, stableAfterMs: 3_000, jitterRatio: 0.2 };

async function makeStore(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-restart-policy-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "workers.sqlite");
  let store = new SqliteWorkerRegistryStore(path);
  t.after(() => store.close());
  return { path, get store() { return store; }, reopen() { store.close(); store = new SqliteWorkerRegistryStore(path); return store; } };
}

test("restart budget, exponential backoff and quarantine survive database reopen", async (t) => {
  const db = await makeStore(t);
  const first = await db.store.claimRestartAttempt({ workerId: "worker-A", now: t0, config, jitterSample: 0.5 });
  assert.equal(first.allowed, true);
  if (!first.allowed) return;
  assert.equal(first.attempt, 1);
  assert.equal(first.delayMs, 1_000);
  assert.equal(first.nextAllowedAt, plus(1_000));

  db.reopen();
  const early = await db.store.claimRestartAttempt({ workerId: "worker-A", now: plus(500), config, jitterSample: 0.5 });
  assert.equal(early.allowed, false);
  if (early.allowed) return;
  assert.equal(early.reason, "backoff");
  assert.equal(early.nextAllowedAt, plus(1_000));

  const second = await db.store.claimRestartAttempt({ workerId: "worker-A", now: plus(1_000), config, jitterSample: 0.5 });
  assert.equal(second.allowed, true);
  if (!second.allowed) return;
  assert.equal(second.attempt, 2);
  assert.equal(second.delayMs, 2_000);
  await db.store.recordRestartFailure({ workerId: "worker-A", now: plus(1_000), failureCode: "controller_failed", maxAttempts: config.maxAttempts });

  db.reopen();
  const blocked = await db.store.claimRestartAttempt({ workerId: "worker-A", now: plus(5_000), config, jitterSample: 0.5 });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.reason, "quarantined");
  const state = await db.store.getRestartPolicy("worker-A");
  assert.equal(state?.attemptsInWindow, 2);
  assert.equal(state?.quarantinedAt, plus(1_000));
  assert.equal(state?.lastFailureCode, "controller_failed");
});

test("owner authorization is required to clear crash-loop quarantine", async (t) => {
  const db = await makeStore(t);
  await db.store.claimRestartAttempt({ workerId: "worker-A", now: t0, config: { ...config, maxAttempts: 1 }, jitterSample: 0.5 });
  await db.store.recordRestartFailure({ workerId: "worker-A", now: t0, failureCode: "controller_error", maxAttempts: 1 });
  await assert.rejects(db.store.clearRestartQuarantine({ workerId: "worker-A", now: plus(2_000), authorize: () => false }), /Owner authorization/);
  assert.equal(await db.store.clearRestartQuarantine({ workerId: "worker-A", now: plus(2_000), authorize: () => true }), true);
  const next = await db.store.claimRestartAttempt({ workerId: "worker-A", now: plus(2_000), config, jitterSample: 0.5 });
  assert.equal(next.allowed, true);
  if (next.allowed) assert.equal(next.attempt, 1);
});

test("a replacement that remains healthy for the stability window resets accumulated failures", async (t) => {
  const db = await makeStore(t);
  await db.store.claimRestartAttempt({ workerId: "worker-A", now: t0, config, jitterSample: 0.5 });
  await db.store.recordRestartFailure({ workerId: "worker-A", now: t0, failureCode: "controller_failed", maxAttempts: config.maxAttempts });
  assert.equal(await db.store.resetRestartPolicyAfterStable({ workerId: "worker-A", now: plus(2_999), startedAt: t0, stableAfterMs: config.stableAfterMs }), false);
  assert.equal(await db.store.resetRestartPolicyAfterStable({ workerId: "worker-A", now: plus(3_000), startedAt: t0, stableAfterMs: config.stableAfterMs }), true);
  const state = await db.store.getRestartPolicy("worker-A");
  assert.equal(state?.attemptsInWindow, 0);
  assert.equal(state?.quarantinedAt, undefined);
  assert.equal(state?.lastFailureCode, undefined);
});

test("schema v1 migrates transactionally and preserves registered worker incarnations", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "toloou-restart-migration-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "workers.sqlite");
  const raw = new Database(path);
  raw.exec("CREATE TABLE worker_registry_meta (singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1), schema_version INTEGER NOT NULL) STRICT");
  raw.exec("INSERT INTO worker_registry_meta (singleton_id, schema_version) VALUES (1, 1)");
  raw.exec("CREATE TABLE worker_instances (worker_id TEXT NOT NULL, instance_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('active','stopping','stopped')), started_at TEXT NOT NULL, last_heartbeat_at TEXT NOT NULL, lease_expires_at TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision >= 1), PRIMARY KEY (worker_id, instance_id)) STRICT");
  raw.exec("INSERT INTO worker_instances VALUES ('worker-A','instance-1','active','2026-12-27T09:00:00.000Z','2026-12-27T09:00:00.000Z','2026-12-27T09:01:00.000Z',1)");
  raw.close();

  const migrated = new SqliteWorkerRegistryStore(path);
  t.after(() => migrated.close());
  const workers = await migrated.listWorkers({ now: t0 });
  assert.equal(workers.length, 1);
  assert.equal(workers[0].instanceId, "instance-1");
  await migrated.claimRestartAttempt({ workerId: "worker-A", now: t0, config, jitterSample: 0.5 });
  migrated.close();

  const verify = new Database(path);
  assert.equal(verify.prepare("SELECT schema_version FROM worker_registry_meta WHERE singleton_id = 1").get().schema_version, 2);
  assert.equal(verify.prepare("SELECT COUNT(*) AS count FROM worker_instances").get().count, 1);
  assert.equal(verify.prepare("SELECT COUNT(*) AS count FROM worker_restart_policies").get().count, 1);
  verify.close();
});
