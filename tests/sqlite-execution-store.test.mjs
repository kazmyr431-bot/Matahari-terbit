import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ExecutionConflictError,
  InMemoryExecutionStore,
} from "../src/storage/execution-store.ts";
import {
  ExecutionStoreCorruptionError,
  SqliteExecutionStore,
} from "../src/storage/sqlite-execution-store.ts";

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

async function temporaryDatabase(t) {
  const directory = await mkdtemp(join(tmpdir(), "toloou-execution-"));
  t.after(async () => rm(directory, { recursive: true, force: true }));
  return join(directory, "executions.sqlite");
}

test("persists execution snapshots across store close and reopen", async (t) => {
  const path = await temporaryDatabase(t);
  const first = new SqliteExecutionStore(path);
  const created = await first.create(record());
  assert.equal(created.created, true);
  assert.equal(created.execution.revision, 1);
  first.close();

  const reopened = new SqliteExecutionStore(path);
  t.after(() => reopened.close());
  assert.deepEqual(await reopened.get("exec-1"), created.execution);
});

test("enforces scoped idempotency atomically across database connections", async (t) => {
  const path = await temporaryDatabase(t);
  const first = new SqliteExecutionStore(path);
  const second = new SqliteExecutionStore(path);
  t.after(() => { first.close(); second.close(); });

  await first.create(record());
  const duplicate = await second.create(record({ executionId: "exec-2" }));
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.execution.executionId, "exec-1");

  const otherProject = await second.create(record({
    executionId: "exec-3",
    projectId: "project-2",
  }));
  assert.equal(otherProject.created, true);
});

test("uses revision compare-and-swap across independent connections", async (t) => {
  const path = await temporaryDatabase(t);
  const first = new SqliteExecutionStore(path);
  const second = new SqliteExecutionStore(path);
  t.after(() => { first.close(); second.close(); });

  const { execution } = await first.create(record());
  const updated = await second.save({ ...execution, status: "running" }, 1);
  assert.equal(updated.revision, 2);
  await assert.rejects(
    first.save({ ...execution, status: "succeeded" }, 1),
    (error) => error instanceof ExecutionConflictError
      && /revision changed/.test(error.message),
  );
});

test("rejects duplicate execution IDs and conflicting idempotency-key updates", async (t) => {
  const path = await temporaryDatabase(t);
  const store = new SqliteExecutionStore(path);
  t.after(() => store.close());

  const first = await store.create(record());
  await assert.rejects(store.create(record()), ExecutionConflictError);

  await store.create(record({ executionId: "exec-2", idempotencyKey: "request-2" }));
  await assert.rejects(
    store.save({ ...first.execution, idempotencyKey: "request-2" }, 1),
    ExecutionConflictError,
  );
});

test("lists only recoverable executions in deterministic update order", async (t) => {
  const path = await temporaryDatabase(t);
  const store = new SqliteExecutionStore(path);
  t.after(() => store.close());

  await store.create(record({ executionId: "done", idempotencyKey: undefined, status: "succeeded" }));
  await store.create(record({ executionId: "later", idempotencyKey: undefined,
    status: "running", updatedAt: "2026-12-25T12:02:00.000Z" }));
  await store.create(record({ executionId: "earlier", idempotencyKey: undefined,
    status: "waiting", updatedAt: "2026-12-25T12:01:00.000Z" }));

  const recoverable = await store.listRecoverable();
  assert.deepEqual(recoverable.map((item) => item.executionId), ["earlier", "later"]);
});

test("reports a corrupted stored snapshot instead of returning altered data", async (t) => {
  const path = await temporaryDatabase(t);
  const store = new SqliteExecutionStore(path);
  await store.create(record());
  store.close();

  const database = new Database(path);
  database.prepare("UPDATE executions SET snapshot_json = ? WHERE execution_id = ?")
    .run("{broken-json", "exec-1");
  database.close();

  const reopened = new SqliteExecutionStore(path);
  t.after(() => reopened.close());
  await assert.rejects(reopened.get("exec-1"), ExecutionStoreCorruptionError);
});

test("does not silently reset an unreadable database file", async (t) => {
  const path = await temporaryDatabase(t);
  await writeFile(path, "this is not a SQLite database");
  assert.throws(() => new SqliteExecutionStore(path));
});

test("rejects in-memory paths because they cannot survive process restart", () => {
  assert.throws(() => new SqliteExecutionStore(":memory:"), /file path/);
});

test("keeps the existing in-memory adapter behavior for isolated unit tests", async () => {
  const store = new InMemoryExecutionStore();
  const result = await store.create(record());
  assert.equal(result.created, true);
  assert.equal((await store.get("exec-1"))?.revision, 1);
});
