import test from "node:test";
import assert from "node:assert/strict";
import { SystemdWorkerProcessController } from "../src/scheduler/systemd-worker-process-controller.ts";

const oldInvocation = "11111111111111111111111111111111";
const newInvocation = "22222222222222222222222222222222";
const snapshot = ({ load = "loaded", active = "inactive", pid = 0, invocation = "", sub = active } = {}) => [
  "LoadState=" + load,
  "ActiveState=" + active,
  "SubState=" + sub,
  "MainPID=" + pid,
  "InvocationID=" + invocation,
  "ExecMainStartTimestamp=",
].join("\n");

function controller(commandRunner, overrides = {}) {
  return new SystemdWorkerProcessController({
    unitByWorkerId: { "worker-A": "toloou-worker.service" },
    commandRunner,
    now: () => new Date("2026-12-26T12:00:10.000Z"),
    sleep: async () => {},
    startupTimeoutMs: 1_000,
    ...overrides,
  });
}

test("systemd inspection distinguishes active, conclusively inactive and unknown states", async () => {
  const states = [
    snapshot({ active: "active", sub: "running", pid: 123, invocation: oldInvocation }),
    snapshot({ active: "inactive", pid: 0 }),
    snapshot({ load: "not-found", active: "inactive", pid: 0 }),
  ];
  const adapter = controller(async () => states.shift());
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldInvocation }), "running");
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldInvocation }), "not_running");
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldInvocation }), "unknown");
});

test("inspection fails closed for transitional states and malformed process metadata", async () => {
  const states = [
    snapshot({ active: "activating", sub: "start" }),
    "LoadState=loaded\nActiveState=active\nSubState=running\nMainPID=not-a-pid\nInvocationID=" + oldInvocation,
  ];
  const adapter = controller(async () => states.shift());
  assert.equal(await adapter.inspect({ workerId: "worker-A", instanceId: oldInvocation }), "unknown");
  await assert.rejects(adapter.inspect({ workerId: "worker-A", instanceId: oldInvocation }), /invalid MainPID/);
});

test("recovery starts only a confirmed inactive allowlisted unit and returns its fresh systemd invocation", async () => {
  const calls = [];
  let showCount = 0;
  const adapter = controller(async (executable, args, timeoutMs) => {
    calls.push({ executable, args, timeoutMs });
    if (args[0] === "start") return "";
    showCount += 1;
    return showCount === 1
      ? snapshot({ active: "inactive", pid: 0 })
      : snapshot({ active: "active", sub: "running", pid: 456, invocation: newInvocation });
  }, { userMode: true });

  const result = await adapter.restart({
    workerId: "worker-A",
    previousInstanceId: oldInvocation,
    recoveryKey: "worker-recovery:worker-A:" + oldInvocation,
  });

  assert.equal(result.status, "started");
  assert.equal(result.instanceId, newInvocation);
  assert.equal(result.startedAt, "2026-12-26T12:00:10.000Z");
  assert.equal(result.leaseMs, 15_000);
  assert.equal(calls[0].executable, "systemctl");
  assert.equal(calls[0].args[0], "--user");
  assert.ok(calls.some((call) => call.args[1] === "start" && call.args[2] === "toloou-worker.service"));
  assert.ok(calls.every((call) => call.timeoutMs === 5_000));
});

test("recovery refuses to start an active, unknown, missing or unallowlisted service", async () => {
  let starts = 0;
  const activeAdapter = controller(async (_exe, args) => {
    if (args[0] === "start") starts += 1;
    return snapshot({ active: "active", sub: "running", pid: 123, invocation: oldInvocation });
  });
  const active = await activeAdapter.restart({
    workerId: "worker-A", previousInstanceId: oldInvocation,
    recoveryKey: "worker-recovery:worker-A:" + oldInvocation,
  });
  assert.equal(active.status, "failed");
  assert.equal(starts, 0);

  const unknownAdapter = controller(async () => snapshot({ load: "not-found" }));
  const unknown = await unknownAdapter.restart({
    workerId: "worker-A", previousInstanceId: oldInvocation,
    recoveryKey: "worker-recovery:worker-A:" + oldInvocation,
  });
  assert.equal(unknown.status, "failed");

  await assert.rejects(
    activeAdapter.inspect({ workerId: "worker-B", instanceId: oldInvocation }),
    /not allowlisted/,
  );
});

test("recovery validates stable identity and rejects invalid unit configuration", async () => {
  const adapter = controller(async () => snapshot());
  await assert.rejects(adapter.restart({
    workerId: "worker-A", previousInstanceId: oldInvocation, recoveryKey: "wrong-key",
  }), /recoveryKey/);
  assert.throws(() => new SystemdWorkerProcessController({
    unitByWorkerId: { "worker-A": "../../unsafe.service" },
  }), /Invalid systemd service unit/);
  assert.throws(() => new SystemdWorkerProcessController({
    unitByWorkerId: {},
  }), /At least one systemd worker unit/);
});

test("a failed systemctl start is reported without claiming recovery", async () => {
  let showCount = 0;
  const adapter = controller(async (_exe, args) => {
    if (args[0] === "start") throw new Error("permission denied");
    showCount += 1;
    return snapshot({ active: "inactive", pid: 0 });
  });
  const result = await adapter.restart({
    workerId: "worker-A", previousInstanceId: oldInvocation,
    recoveryKey: "worker-recovery:worker-A:" + oldInvocation,
  });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /permission denied/);
  assert.equal(showCount, 1);
});
