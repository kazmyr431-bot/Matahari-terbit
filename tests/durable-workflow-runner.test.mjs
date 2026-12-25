import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteExecutionStore } from "../src/storage/sqlite-execution-store.ts";
import {
  DurableExecutionRecoveryRequiredError,
  executeDurableWorkflow,
} from "../src/engine/durable-workflow-runner.ts";

const definition = {
  id: "version-1",
  workflowId: "workflow-1",
  version: 1,
  createdAt: "2026-12-25T12:00:00.000Z",
  createdBy: { kind: "human", id: "user-1" },
  nodes: [
    { id: "start", kind: "trigger", type: "manual", typeVersion: 1, name: "Start", parameters: {} },
    { id: "work", kind: "action", type: "append", typeVersion: 1, name: "Append", parameters: { suffix: "-done" } },
  ],
  edges: [{ id: "edge-1", sourceNodeId: "start", targetNodeId: "work" }],
  triggers: [],
};

async function databasePath(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-durable-runner-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  return join(directory, "executions.sqlite");
}

test("persists workflow lifecycle and final step results in SQLite", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteExecutionStore(path);
  t.after(() => store.close());
  const run = await executeDurableWorkflow({
    store, executionId: "durable-1", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "request-1",
    handlers: new Map([["append", ({ input, node }) => input + String(node.parameters.suffix)]]),
  });
  assert.equal(run.created, true);
  assert.equal(run.execution.status, "succeeded");
  assert.equal(run.execution.output, "hello-done");
  assert.equal(run.execution.steps[1].status, "succeeded");
  assert.equal(run.execution.steps.length, 2);
  assert.equal(run.execution.steps[0].status, "succeeded");
  assert.equal(run.execution.revision, 7);
  store.close();

  const reopened = new SqliteExecutionStore(path);
  t.after(() => reopened.close());
  const persisted = await reopened.get("durable-1");
  assert.equal(persisted?.status, "succeeded");
  assert.equal(persisted?.steps[1].output, "hello-done");
});

test("does not execute a completed idempotent request a second time after restart", async (t) => {
  const path = await databasePath(t);
  const firstStore = new SqliteExecutionStore(path);
  const first = await executeDurableWorkflow({
    store: firstStore, executionId: "durable-2", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "same-request",
    handlers: new Map([["append", ({ input }) => input + "-done"]]),
  });
  firstStore.close();

  const reopened = new SqliteExecutionStore(path);
  t.after(() => reopened.close());
  let calls = 0;
  const repeated = await executeDurableWorkflow({
    store: reopened, executionId: "different-id", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "same-request",
    handlers: new Map([["append", ({ input }) => { calls += 1; return input; }]]),
  });
  assert.equal(repeated.created, false);
  assert.equal(repeated.execution.executionId, "durable-2");
  assert.equal(repeated.execution.status, "succeeded");
  assert.equal(calls, 0);
  assert.equal(first.execution.output, repeated.execution.output);
});

test("resumes a running execution with no node checkpoint because no handler has started", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteExecutionStore(path);
  t.after(() => store.close());
  await store.create({
    schemaVersion: 1, executionId: "interrupted", projectId: "project-1",
    workflowId: "workflow-1", workflowVersionId: "version-1", status: "running",
    input: "hello", idempotencyKey: "interrupted-request", steps: [],
    createdAt: "2026-12-25T12:00:00.000Z", updatedAt: "2026-12-25T12:01:00.000Z",
    startedAt: "2026-12-25T12:00:01.000Z", revision: 0,
  });
  let calls = 0;
  const resumed = await executeDurableWorkflow({
    store, executionId: "retry-id", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "interrupted-request",
    handlers: new Map([["append", ({ input }) => { calls += 1; return input + "-resumed"; }]]),
  });
  assert.equal(resumed.created, false);
  assert.equal(resumed.execution.executionId, "interrupted");
  assert.equal(resumed.execution.status, "succeeded");
  assert.equal(calls, 1);
});


test("resumes after reopening SQLite without rerunning completed nodes or losing their outputs", async (t) => {
  const path = await databasePath(t);
  const firstDefinition = {
    ...definition,
    nodes: [
      definition.nodes[0],
      { id: "first", kind: "action", type: "first", typeVersion: 1, name: "First", parameters: {} },
      { id: "second", kind: "action", type: "second", typeVersion: 1, name: "Second", parameters: {} },
    ],
    edges: [
      { id: "edge-1", sourceNodeId: "start", targetNodeId: "first" },
      { id: "edge-2", sourceNodeId: "first", targetNodeId: "second" },
    ],
  };
  const initialStore = new SqliteExecutionStore(path);
  await initialStore.create({
    schemaVersion: 1, executionId: "resume-after-restart", projectId: "project-1",
    workflowId: firstDefinition.workflowId, workflowVersionId: firstDefinition.id, status: "running",
    input: "hello", idempotencyKey: "resume-request",
    steps: [
      { nodeId: "start", status: "succeeded", attempt: 1, input: "hello", output: "hello",
        startedAt: "2026-12-25T12:00:01.000Z", finishedAt: "2026-12-25T12:00:02.000Z" },
      { nodeId: "first", status: "succeeded", attempt: 1, input: "hello", output: "hello-one",
        startedAt: "2026-12-25T12:00:03.000Z", finishedAt: "2026-12-25T12:00:04.000Z" },
    ],
    createdAt: "2026-12-25T12:00:00.000Z", updatedAt: "2026-12-25T12:00:04.000Z",
    startedAt: "2026-12-25T12:00:00.500Z", revision: 0,
  });
  initialStore.close();

  const reopened = new SqliteExecutionStore(path);
  t.after(() => reopened.close());
  let firstCalls = 0;
  let secondCalls = 0;
  const resumed = await executeDurableWorkflow({
    store: reopened, executionId: "new-request-id", projectId: "project-1",
    definition: firstDefinition, input: "hello", idempotencyKey: "resume-request",
    handlers: new Map([
      ["first", ({ input }) => { firstCalls += 1; return String(input) + "-wrong"; }],
      ["second", ({ input }) => { secondCalls += 1; return String(input) + "-two"; }],
    ]),
  });
  assert.equal(resumed.created, false);
  assert.equal(resumed.execution.status, "succeeded");
  assert.equal(resumed.execution.executionId, "resume-after-restart");
  assert.equal(resumed.execution.output, "hello-one-two");
  assert.equal(resumed.execution.steps.length, 3);
  assert.equal(resumed.execution.steps[1].output, "hello-one");
  assert.equal(firstCalls, 0);
  assert.equal(secondCalls, 1);
});

test("requires reconciliation when a node checkpoint is still running", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteExecutionStore(path);
  t.after(() => store.close());
  await store.create({
    schemaVersion: 1, executionId: "ambiguous-node", projectId: "project-1",
    workflowId: definition.workflowId, workflowVersionId: definition.id, status: "running",
    input: "hello", idempotencyKey: "ambiguous-request",
    steps: [
      { nodeId: "start", status: "succeeded", attempt: 1, input: "hello", output: "hello" },
      { nodeId: "work", status: "running", attempt: 1, input: "hello" },
    ],
    createdAt: "2026-12-25T12:00:00.000Z", updatedAt: "2026-12-25T12:00:04.000Z",
    revision: 0,
  });
  let calls = 0;
  await assert.rejects(executeDurableWorkflow({
    store, executionId: "ambiguous-retry", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "ambiguous-request",
    handlers: new Map([["append", ({ input }) => { calls += 1; return input; }]]),
  }), DurableExecutionRecoveryRequiredError);
  assert.equal(calls, 0);
});


test("keeps an ambiguous running checkpoint when persistence fails after a handler side effect", async (t) => {
  const path = await databasePath(t);
  const durableStore = new SqliteExecutionStore(path);
  t.after(() => durableStore.close());
  let saves = 0;
  let handlerCalls = 0;
  const failingStore = {
    create: (...args) => durableStore.create(...args),
    get: (...args) => durableStore.get(...args),
    listRecoverable: (...args) => durableStore.listRecoverable(...args),
    save: async (...args) => {
      saves += 1;
      // Save 1 marks the execution running, saves 2-3 checkpoint the trigger,
      // save 4 marks the action node running, and save 5 checkpoints its result.
      // Fail only after the action handler has produced its side effect.
      if (saves === 5) throw new Error("simulated disk write failure");
      return durableStore.save(...args);
    },
  };
  const { DurableCheckpointPersistenceError } = await import("../src/engine/durable-workflow-runner.ts");
  await assert.rejects(executeDurableWorkflow({
    store: failingStore, executionId: "checkpoint-failure", projectId: "project-1",
    definition, input: "hello",
    handlers: new Map([["append", ({ input }) => { handlerCalls += 1; return input + "-done"; }]]),
  }), DurableCheckpointPersistenceError);
  assert.equal(handlerCalls, 1);
  const persisted = await durableStore.get("checkpoint-failure");
  assert.equal(persisted.status, "running");
  assert.equal(persisted.steps.find((step) => step.nodeId === "work")?.status, "running");
});


test("persists cooperative cancellation as a terminal execution state", async (t) => {
  const path = await databasePath(t);
  const store = new SqliteExecutionStore(path);
  t.after(() => store.close());
  const controller = new AbortController();
  const runPromise = executeDurableWorkflow({
    store, executionId: "cancelled-run", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "cancel-request", signal: controller.signal,
    handlers: new Map([["append", ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
      setTimeout(() => controller.abort(), 0);
    })]]),
  });
  const run = await runPromise;
  assert.equal(run.execution.status, "cancelled");
  assert.equal(run.result?.status, "cancelled");
  assert.equal(run.execution.steps.find((step) => step.nodeId === "work")?.status, "cancelled");
  const repeated = await executeDurableWorkflow({
    store, executionId: "cancelled-run-again", projectId: "project-1", definition,
    input: "hello", idempotencyKey: "cancel-request",
    handlers: new Map([["append", () => { throw new Error("must not rerun"); }]]),
  });
  assert.equal(repeated.created, false);
  assert.equal(repeated.execution.status, "cancelled");
  assert.equal((await store.get("cancelled-run"))?.status, "cancelled");
});
