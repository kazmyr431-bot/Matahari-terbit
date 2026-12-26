import test from "node:test";
import assert from "node:assert/strict";
import { DockerWorkerProcessController } from "../src/scheduler/docker-worker-process-controller.ts";

const oldStart = "2026-12-26T11:00:00.000Z";
const newStart = "2026-12-26T12:00:00.000Z";
const state = ({ running = false, status = running ? "running" : "exited", startedAt = oldStart } = {}) =>
  JSON.stringify({ Running: running, Status: status, StartedAt: startedAt });

function controller(commandRunner, overrides = {}) {
  return new DockerWorkerProcessController({
    containerByWorkerId: { "worker-A": "toloou-worker-a" },
    commandRunner,
    sleep: async () => {},
    startupTimeoutMs: 1_000,
    ...overrides,
  });
}

test("Docker inspection distinguishes running, exact exited incarnation and unknown state", async () => {
  const snapshots = [
    state({ running: true }),
    state({ running: false, status: "exited", startedAt: oldStart }),
    state({ running: false, status: "created" }),
  ];
  const adapter = controller(async () => snapshots.shift());
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldStart }), "running");
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldStart }), "not_running");
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldStart }), "unknown");
});

test("Docker inspection fails closed for malformed state and stale incarnation", async () => {
  const snapshots = [
    state({ running: false, status: "exited", startedAt: newStart }),
    "{bad-json",
  ];
  const adapter = controller(async () => snapshots.shift());
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldStart }), "unknown");
  await assert.rejects(
    adapter.inspect({ workerId: "worker-A", instanceId: oldStart }),
    /malformed container state/,
  );
});

test("recovery starts only the exact exited allowlisted container and returns its new incarnation", async () => {
  const calls = [];
  let inspectCount = 0;
  const adapter = controller(async (executable, args, timeoutMs) => {
    calls.push({ executable, args, timeoutMs });
    if (args[0] === "start") return "toloou-worker-a";
    inspectCount += 1;
    return inspectCount === 1
      ? state({ running: false, status: "exited", startedAt: oldStart })
      : state({ running: true, startedAt: newStart });
  });
  const result = await adapter.restart({
    workerId: "worker-A",
    previousInstanceId: oldStart,
    recoveryKey: "worker-recovery:worker-A:" + oldStart,
  });
  assert.deepEqual(result, {
    status: "started",
    instanceId: newStart,
    startedAt: newStart,
    leaseMs: 15_000,
  });
  assert.equal(calls[0].executable, "docker");
  assert.deepEqual(calls[1].args, ["start", "toloou-worker-a"]);
  assert.ok(calls.every((call) => call.timeoutMs === 5_000));
});

test("recovery refuses running, newly replaced, created and unallowlisted containers", async () => {
  let starts = 0;
  const active = controller(async (_exe, args) => {
    if (args[0] === "start") starts += 1;
    return state({ running: true, startedAt: newStart });
  });
  const result = await active.restart({
    workerId: "worker-A", previousInstanceId: oldStart,
    recoveryKey: "worker-recovery:worker-A:" + oldStart,
  });
  assert.equal(result.status, "failed");
  assert.equal(starts, 0);

  const stale = controller(async () => state({ status: "exited", startedAt: newStart }));
  const staleResult = await stale.restart({
    workerId: "worker-A", previousInstanceId: oldStart,
    recoveryKey: "worker-recovery:worker-A:" + oldStart,
  });
  assert.equal(staleResult.status, "failed");

  const created = controller(async () => state({ status: "created" }));
  const createdResult = await created.restart({
    workerId: "worker-A", previousInstanceId: oldStart,
    recoveryKey: "worker-recovery:worker-A:" + oldStart,
  });
  assert.equal(createdResult.status, "failed");

  await assert.rejects(
    active.inspect({ workerId: "worker-B", instanceId: oldStart }),
    /allowlisted/,
  );
});

test("recovery validates identity and rejects unsafe container references", async () => {
  const adapter = controller(async () => state());
  await assert.rejects(adapter.restart({
    workerId: "worker-A", previousInstanceId: oldStart, recoveryKey: "wrong",
  }), /recoveryKey/);
  assert.throws(() => new DockerWorkerProcessController({
    containerByWorkerId: { "worker-A": "--privileged" },
  }), /Invalid Docker container reference/);
  assert.throws(() => new DockerWorkerProcessController({
    containerByWorkerId: {},
  }), /At least one Docker worker container/);
});

test("a Docker start failure is reported without claiming recovery", async () => {
  const adapter = controller(async (_exe, args) => {
    if (args[0] === "start") throw new Error("daemon unavailable");
    return state({ status: "exited" });
  });
  const result = await adapter.restart({
    workerId: "worker-A", previousInstanceId: oldStart,
    recoveryKey: "worker-recovery:worker-A:" + oldStart,
  });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /daemon unavailable/);
});
