import test from "node:test";
import assert from "node:assert/strict";
import {
  ExecutionConflictError,
  InMemoryExecutionStore,
} from "../src/storage/execution-store.ts";

const record = (overrides = {}) => ({
  schemaVersion: 1,
  executionId: "exec-1",
  projectId: "project-1",
  workflowId: "workflow-1",
  workflowVersionId: "version-1",
  status: "queued",
  input: { prompt: "hello" },
  steps: [],
  idempotencyKey: "request-1",
  createdAt: "2026-12-25T12:00:00.000Z",
  updatedAt: "2026-12-25T12:00:00.000Z",
  revision: 0,
  ...overrides,
});

test("creates and reads an isolated execution snapshot", async () => {
  const store = new InMemoryExecutionStore();
  const created = await store.create(record());
  assert.equal(created.created, true);
  assert.equal(created.execution.revision, 1);
  created.execution.input.prompt = "mutated";
  const loaded = await store.get("exec-1");
  assert.deepEqual(loaded?.input, { prompt: "hello" });
});

test("returns the existing execution for a repeated scoped idempotency key", async () => {
  const store = new InMemoryExecutionStore();
  await store.create(record());
  const repeated = await store.create(record({ executionId: "exec-2" }));
  assert.equal(repeated.created, false);
  assert.equal(repeated.execution.executionId, "exec-1");
});

test("rejects duplicate execution identifiers", async () => {
  const store = new InMemoryExecutionStore();
  await store.create(record());
  await assert.rejects(store.create(record()), ExecutionConflictError);
});

test("uses optimistic revisions when saving execution snapshots", async () => {
  const store = new InMemoryExecutionStore();
  const { execution } = await store.create(record());
  const saved = await store.save({ ...execution, status: "running" }, execution.revision);
  assert.equal(saved.revision, 2);
  assert.equal(saved.status, "running");
  await assert.rejects(
    store.save({ ...saved, status: "succeeded" }, execution.revision),
    ExecutionConflictError,
  );
});

test("lists only recoverable executions in update order", async () => {
  const store = new InMemoryExecutionStore();
  await store.create(record({ executionId: "done", idempotencyKey: undefined, status: "succeeded" }));
  await store.create(record({ executionId: "later", idempotencyKey: undefined,
    status: "running", updatedAt: "2026-12-25T12:02:00.000Z" }));
  await store.create(record({ executionId: "earlier", idempotencyKey: undefined,
    status: "waiting", updatedAt: "2026-12-25T12:01:00.000Z" }));
  const recoverable = await store.listRecoverable();
  assert.deepEqual(recoverable.map((item) => item.executionId), ["earlier", "later"]);
});
