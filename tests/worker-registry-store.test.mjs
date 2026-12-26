import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SchedulerStoreConflictError } from "../src/scheduler/scheduler-store.ts";
import { SqliteWorkerRegistryStore } from "../src/storage/worker-registry-store.ts";

const now = "2026-12-26T10:00:00.000Z";
async function pathFor(t) {
  const dir = await mkdtemp(join(tmpdir(), "toloou-worker-registry-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return join(dir, "scheduler.sqlite");
}

test("registers distinct process incarnations and persists worker presence across restart", async (t) => {
  const path = await pathFor(t);
  const first = new SqliteWorkerRegistryStore(path);
  const registered = await first.registerWorker({
    workerId: "worker-A", instanceId: "instance-1", now, leaseMs: 3_000,
  });
  assert.equal(registered.state, "active");
  assert.equal(registered.health, "healthy");
  assert.equal(registered.revision, 1);
  first.close();

  const reopened = new SqliteWorkerRegistryStore(path);
  t.after(() => reopened.close());
  const rows = await reopened.listWorkers({ now });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].instanceId, "instance-1");
  assert.equal(rows[0].health, "healthy");
});

test("heartbeats extend presence lease and reject stale, inactive or duplicate incarnations", async (t) => {
  const path = await pathFor(t);
  const store = new SqliteWorkerRegistryStore(path);
  t.after(() => store.close());
  await store.registerWorker({ workerId: "worker-A", instanceId: "instance-1", now, leaseMs: 3_000 });
  const heartbeat = await store.heartbeatWorker({
    workerId: "worker-A", instanceId: "instance-1",
    now: "2026-12-26T10:00:01.000Z", leaseMs: 5_000,
  });
  assert.equal(heartbeat.lastHeartbeatAt, "2026-12-26T10:00:01.000Z");
  assert.equal(heartbeat.leaseExpiresAt, "2026-12-26T10:00:06.000Z");
  assert.equal(heartbeat.revision, 2);
  await assert.rejects(store.registerWorker({
    workerId: "worker-A", instanceId: "instance-1", now, leaseMs: 3_000,
  }), SchedulerStoreConflictError);
  await assert.rejects(store.heartbeatWorker({
    workerId: "worker-A", instanceId: "instance-1",
    now: "2026-12-26T10:00:06.000Z", leaseMs: 5_000,
  }), SchedulerStoreConflictError);
});

test("reports an expired active lease as suspected unavailable, not dead", async (t) => {
  const path = await pathFor(t);
  const store = new SqliteWorkerRegistryStore(path);
  t.after(() => store.close());
  await store.registerWorker({ workerId: "worker-A", instanceId: "instance-1", now, leaseMs: 2_000 });
  const rows = await store.listWorkers({ now: "2026-12-26T10:00:02.000Z" });
  assert.equal(rows[0].state, "active");
  assert.equal(rows[0].health, "suspected_unavailable");
  assert.equal(rows[0].lastHeartbeatAt, now);
  await assert.rejects(store.heartbeatWorker({
    workerId: "worker-A", instanceId: "instance-1",
    now: "2026-12-26T10:00:02.000Z", leaseMs: 5_000,
  }), SchedulerStoreConflictError);
});

test("enforces monotonic graceful worker lifecycle transitions", async (t) => {
  const path = await pathFor(t);
  const store = new SqliteWorkerRegistryStore(path);
  t.after(() => store.close());
  await store.registerWorker({ workerId: "worker-A", instanceId: "instance-1", now, leaseMs: 3_000 });
  const stopping = await store.transitionWorker({
    workerId: "worker-A", instanceId: "instance-1",
    now: "2026-12-26T10:00:01.000Z", state: "stopping",
  });
  assert.equal(stopping.state, "stopping");
  assert.equal(stopping.health, "stopping");
  const stopped = await store.transitionWorker({
    workerId: "worker-A", instanceId: "instance-1",
    now: "2026-12-26T10:00:02.000Z", state: "stopped",
  });
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.health, "stopped");
  assert.equal(stopped.leaseExpiresAt, "2026-12-26T10:00:02.000Z");
  assert.equal((await store.transitionWorker({
    workerId: "worker-A", instanceId: "instance-1",
    now: "2026-12-26T10:00:03.000Z", state: "stopping",
  })).state, "stopped");
});

test("validates timestamps, leases, identities and list limits", async (t) => {
  const path = await pathFor(t);
  const store = new SqliteWorkerRegistryStore(path);
  t.after(() => store.close());
  await assert.rejects(store.registerWorker({
    workerId: "", instanceId: "instance-1", now, leaseMs: 3_000,
  }), TypeError);
  await assert.rejects(store.registerWorker({
    workerId: "worker-A", instanceId: "instance-1", now: "yesterday", leaseMs: 3_000,
  }), TypeError);
  await assert.rejects(store.registerWorker({
    workerId: "worker-A", instanceId: "instance-1", now, leaseMs: 999,
  }), RangeError);
  await assert.rejects(store.listWorkers({ now, limit: 0 }), RangeError);
});
