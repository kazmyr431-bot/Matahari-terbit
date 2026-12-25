import test from "node:test";
import assert from "node:assert/strict";
import { executeWorkflow, WorkflowPlanError } from "../src/engine/workflow-engine.ts";

const makeDefinition = (overrides = {}) => ({
  id: "version-1",
  workflowId: "workflow-1",
  version: 1,
  createdAt: "2026-12-25T12:00:00.000Z",
  createdBy: { kind: "human", id: "user-1" },
  nodes: [
    { id: "start", kind: "trigger", type: "manual", typeVersion: 1, name: "Start", parameters: {} },
    { id: "first", kind: "action", type: "append", typeVersion: 1, name: "Append", parameters: { suffix: "-a" } },
    { id: "second", kind: "action", type: "append", typeVersion: 1, name: "Append again", parameters: { suffix: "-b" } },
  ],
  edges: [
    { id: "e1", sourceNodeId: "start", targetNodeId: "first" },
    { id: "e2", sourceNodeId: "first", targetNodeId: "second" },
  ],
  triggers: [{ id: "manual", kind: "manual", nodeId: "start", enabled: true, configuration: {} }],
  ...overrides,
});
const appendHandler = async ({ input, node }) => {
  assert.equal(typeof input, "string");
  return input + String(node.parameters.suffix);
};

test("executes multiple steps and passes output forward", async () => {
  const result = await executeWorkflow({ executionId: "exec-1", definition: makeDefinition(),
    input: "hello", handlers: new Map([["append", appendHandler]]) });
  assert.equal(result.status, "succeeded");
  assert.equal(result.output, "hello-a-b");
  assert.deepEqual(result.steps.map((step) => step.status), ["succeeded", "succeeded", "succeeded"]);
});

test("uses topological order even when node storage order differs", async () => {
  const source = makeDefinition();
  source.nodes.reverse();
  const result = await executeWorkflow({ executionId: "exec-2", definition: source,
    input: "x", handlers: new Map([["append", appendHandler]]) });
  assert.equal(result.output, "x-a-b");
  assert.deepEqual(result.steps.map((step) => step.nodeId), ["start", "first", "second"]);
});

test("fails safely when a node executor is missing", async () => {
  const result = await executeWorkflow({ executionId: "exec-3", definition: makeDefinition(), input: "x" });
  assert.equal(result.status, "failed");
  assert.equal(result.steps[1].status, "failed");
  assert.equal(result.steps[2].status, "skipped");
});

test("records handler errors and skips downstream steps", async () => {
  const result = await executeWorkflow({ executionId: "exec-4", definition: makeDefinition(), input: "x",
    handlers: new Map([["append", async () => { throw new Error("intentional test failure"); }]]) });
  assert.equal(result.status, "failed");
  assert.equal(result.steps[1].error?.message, "intentional test failure");
  assert.equal(result.steps[2].status, "skipped");
});

test("rejects cyclic graphs before executing nodes", async () => {
  const source = makeDefinition();
  source.edges.push({ id: "cycle", sourceNodeId: "second", targetNodeId: "first" });
  await assert.rejects(executeWorkflow({ executionId: "exec-5", definition: source,
    input: "x", handlers: new Map([["append", appendHandler]]) }), WorkflowPlanError);
});

test("passes multiple parent outputs as a keyed object", async () => {
  const source = makeDefinition({
    nodes: [
      { id: "left", kind: "action", type: "constant", typeVersion: 1, name: "Left", parameters: { value: "L" } },
      { id: "right", kind: "action", type: "constant", typeVersion: 1, name: "Right", parameters: { value: "R" } },
      { id: "join", kind: "action", type: "join", typeVersion: 1, name: "Join", parameters: {} },
    ],
    edges: [
      { id: "left-join", sourceNodeId: "left", targetNodeId: "join" },
      { id: "right-join", sourceNodeId: "right", targetNodeId: "join" },
    ],
    triggers: [],
  });
  const result = await executeWorkflow({ executionId: "exec-6", definition: source, input: null,
    handlers: new Map([
      ["constant", ({ node }) => node.parameters.value],
      ["join", ({ input }) => {
        assert.deepEqual(input, { left: "L", right: "R" });
        return "LR";
      }],
    ]) });
  assert.equal(result.output, "LR");
});


test("routes only the true condition branch and marks the other branch skipped", async () => {
  const source = makeDefinition({
    nodes: [
      { id: "start", kind: "trigger", type: "manual", typeVersion: 1, name: "Start", parameters: {} },
      { id: "check", kind: "condition", type: "isTrue", typeVersion: 1, name: "Check", parameters: {} },
      { id: "yes", kind: "action", type: "constant", typeVersion: 1, name: "Yes", parameters: { value: "yes" } },
      { id: "no", kind: "action", type: "constant", typeVersion: 1, name: "No", parameters: { value: "no" } },
    ],
    edges: [
      { id: "a", sourceNodeId: "start", targetNodeId: "check" },
      { id: "b", sourceNodeId: "check", targetNodeId: "yes", sourceHandle: "true" },
      { id: "c", sourceNodeId: "check", targetNodeId: "no", sourceHandle: "false" },
    ],
  });
  const result = await executeWorkflow({ executionId: "branch-1", definition: source, input: true,
    handlers: new Map([["isTrue", ({ input }) => input === true], ["constant", ({ node }) => node.parameters.value]]) });
  assert.equal(result.status, "succeeded");
  assert.equal(result.output, "yes");
  assert.equal(result.steps.find((step) => step.nodeId === "no")?.status, "skipped");
});

test("retries a failed node up to its configured attempt limit", async () => {
  let calls = 0;
  const source = makeDefinition({ nodes: [
    { id: "retry", kind: "action", type: "flaky", typeVersion: 1, name: "Flaky", parameters: { maxAttempts: 3 } },
  ], edges: [], triggers: [] });
  const result = await executeWorkflow({ executionId: "retry-1", definition: source, input: "ok",
    handlers: new Map([["flaky", () => { calls += 1; if (calls < 3) throw new Error("temporary"); return "done"; }]]) });
  assert.equal(result.status, "succeeded");
  assert.equal(calls, 3);
  assert.equal(result.steps[0].attempt, 3);
});

test("fails a node that exceeds its configured timeout", async () => {
  const source = makeDefinition({ nodes: [
    { id: "slow", kind: "action", type: "slow", typeVersion: 1, name: "Slow", parameters: { timeoutMs: 5 } },
  ], edges: [], triggers: [] });
  const result = await executeWorkflow({ executionId: "timeout-1", definition: source, input: null,
    handlers: new Map([["slow", () => new Promise((resolve) => setTimeout(() => resolve("late"), 30))]]) });
  assert.equal(result.status, "failed");
  assert.equal(result.error?.code, "node_execution_failed");
});


test("passes an AbortSignal to handlers and records cooperative cancellation", async () => {
  const controller = new AbortController();
  const source = makeDefinition({ nodes: [
    { id: "work", kind: "action", type: "waitForAbort", typeVersion: 1, name: "Wait", parameters: {} },
  ], edges: [], triggers: [] });
  const resultPromise = executeWorkflow({
    executionId: "cancel-1", definition: source, input: null, signal: controller.signal,
    handlers: new Map([["waitForAbort", ({ signal }) => new Promise((resolve, reject) => {
      assert.equal(signal, controller.signal);
      signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
    })]]),
  });
  controller.abort();
  const result = await resultPromise;
  assert.equal(result.status, "cancelled");
  assert.equal(result.steps[0].status, "cancelled");
  assert.equal(result.error?.code, "workflow_cancelled");
});
