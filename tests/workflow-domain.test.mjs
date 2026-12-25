import test from "node:test";
import assert from "node:assert/strict";
import { assertWorkflowDefinition, validateWorkflowDefinition } from "../src/domain/workflow.ts";

const validDefinition = () => ({
  id: "version-1",
  workflowId: "workflow-1",
  version: 1,
  createdAt: "2026-12-25T12:00:00.000Z",
  createdBy: { kind: "human", id: "user-1" },
  nodes: [
    { id: "trigger-1", kind: "trigger", type: "manual", typeVersion: 1, name: "Start", parameters: {} },
    { id: "action-1", kind: "action", type: "notify", typeVersion: 1, name: "Notify", parameters: { message: "hello" } },
  ],
  edges: [{ id: "edge-1", sourceNodeId: "trigger-1", targetNodeId: "action-1" }],
  triggers: [{ id: "entry-1", kind: "manual", nodeId: "trigger-1", enabled: true, configuration: {} }],
});

test("accepts a structurally valid workflow definition", () => {
  assert.deepEqual(validateWorkflowDefinition(validDefinition()), []);
  assert.doesNotThrow(() => assertWorkflowDefinition(validDefinition(), { requireTrigger: true }));
});

test("rejects duplicate node identifiers", () => {
  const definition = validDefinition();
  definition.nodes.push({ ...definition.nodes[0] });
  assert.ok(validateWorkflowDefinition(definition).some((issue) => issue.code === "duplicate_id"));
});

test("rejects edges that reference unknown nodes", () => {
  const definition = validDefinition();
  definition.edges[0].targetNodeId = "missing-node";
  assert.ok(validateWorkflowDefinition(definition).some((issue) => issue.code === "unknown_node"));
});

test("rejects invalid node versions and non-JSON parameters", () => {
  const definition = validDefinition();
  definition.nodes[1].typeVersion = 0;
  definition.nodes[1].parameters = { callback: () => "not serializable" };
  const issues = validateWorkflowDefinition(definition);
  assert.ok(issues.some((issue) => issue.code === "invalid_version"));
  assert.ok(issues.some((issue) => issue.code === "invalid_parameters"));
});

test("requires at least one trigger only when publishing", () => {
  const definition = validDefinition();
  definition.triggers = [];
  assert.deepEqual(validateWorkflowDefinition(definition), []);
  assert.ok(validateWorkflowDefinition(definition, { requireTrigger: true }).some((issue) => issue.code === "trigger_required"));
});

test("rejects malformed trigger references", () => {
  const definition = validDefinition();
  definition.triggers[0].nodeId = "missing-node";
  assert.ok(validateWorkflowDefinition(definition).some((issue) => issue.code === "unknown_node"));
});

test("accepts an agent as the workflow author", () => {
  const definition = validDefinition();
  definition.createdBy = { kind: "agent", id: "agent-planner" };
  assert.deepEqual(validateWorkflowDefinition(definition), []);
});

test("rejects workflow definitions without a valid actor identity", () => {
  const definition = validDefinition();
  definition.createdBy = { kind: "robot", id: "" };
  assert.ok(validateWorkflowDefinition(definition).some((issue) => issue.code === "invalid_actor"));
});
