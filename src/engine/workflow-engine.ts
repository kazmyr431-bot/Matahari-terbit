import type { JsonValue, WorkflowDefinition, WorkflowNode, ExecutionStepStatus } from "../domain/workflow.ts";

export type EngineExecutionStatus = "succeeded" | "failed";
export interface NodeExecutionContext {
  executionId: string;
  node: WorkflowNode;
  input: JsonValue;
  inputsByNode: Readonly<Record<string, JsonValue>>;
}
export type NodeHandler = (context: NodeExecutionContext) => JsonValue | Promise<JsonValue>;
export interface EngineStepResult {
  nodeId: string;
  status: ExecutionStepStatus;
  attempt: number;
  input?: JsonValue;
  output?: JsonValue;
  error?: { code: string; message: string };
  startedAt: string;
  finishedAt: string;
}
export interface EngineExecutionResult {
  executionId: string;
  workflowId: string;
  workflowVersionId: string;
  status: EngineExecutionStatus;
  output?: JsonValue;
  error?: { code: string; message: string };
  steps: EngineStepResult[];
  startedAt: string;
  finishedAt: string;
}
export class WorkflowPlanError extends Error {
  constructor(message: string) { super(message); this.name = "WorkflowPlanError"; }
}
export interface ExecuteWorkflowOptions {
  executionId: string;
  definition: WorkflowDefinition;
  input: JsonValue;
  handlers?: ReadonlyMap<string, NodeHandler>;
  now?: () => Date;
}
function topologicalOrder(definition: WorkflowDefinition): WorkflowNode[] {
  const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
  const indegree = new Map(definition.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map(definition.nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of definition.edges) {
    if (!nodes.has(edge.sourceNodeId) || !nodes.has(edge.targetNodeId)) {
      throw new WorkflowPlanError('Edge "' + edge.id + '" references an unknown node.');
    }
    outgoing.get(edge.sourceNodeId)!.push(edge.targetNodeId);
    indegree.set(edge.targetNodeId, indegree.get(edge.targetNodeId)! + 1);
  }
  const ready = definition.nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const ordered: WorkflowNode[] = [];
  while (ready.length > 0) {
    const nodeId = ready.shift()!;
    ordered.push(nodes.get(nodeId)!);
    for (const targetId of outgoing.get(nodeId)!) {
      const next = indegree.get(targetId)! - 1;
      indegree.set(targetId, next);
      if (next === 0) ready.push(targetId);
    }
  }
  if (ordered.length !== definition.nodes.length) {
    throw new WorkflowPlanError("Workflow contains a cycle; cyclic execution is not supported by the minimal engine.");
  }
  return ordered;
}
function asError(error: unknown): { code: string; message: string } {
  if (error instanceof Error) return { code: "node_execution_failed", message: error.message };
  return { code: "node_execution_failed", message: "Node execution failed with an unknown error." };
}
/** In-process DAG executor. Durable storage, queueing and resume are later stages. */
export async function executeWorkflow(options: ExecuteWorkflowOptions): Promise<EngineExecutionResult> {
  const { executionId, definition, input, handlers = new Map() } = options;
  const now = options.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const ordered = topologicalOrder(definition);
  const incoming = new Map(definition.nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of definition.edges) incoming.get(edge.targetNodeId)!.push(edge.sourceNodeId);
  const outputs = new Map<string, JsonValue>();
  const steps: EngineStepResult[] = [];
  let lastOutput: JsonValue | undefined;
  for (let index = 0; index < ordered.length; index += 1) {
    const node = ordered[index];
    const parentIds = incoming.get(node.id)!;
    const inputsByNode: Record<string, JsonValue> = {};
    for (const parentId of parentIds) {
      const parentOutput = outputs.get(parentId);
      if (parentOutput !== undefined) inputsByNode[parentId] = parentOutput;
    }
    const nodeInput: JsonValue = parentIds.length === 0 ? input
      : parentIds.length === 1 ? inputsByNode[parentIds[0]] : inputsByNode;
    const stepStartedAt = now().toISOString();
    try {
      let output: JsonValue;
      if (node.kind === "trigger") output = nodeInput;
      else {
        const handler = handlers.get(node.type);
        if (!handler) throw new Error('No executor registered for node type "' + node.type + '".');
        output = await handler({ executionId, node, input: nodeInput, inputsByNode });
      }
      outputs.set(node.id, output);
      lastOutput = output;
      steps.push({ nodeId: node.id, status: "succeeded", attempt: 1, input: nodeInput, output,
        startedAt: stepStartedAt, finishedAt: now().toISOString() });
    } catch (error) {
      const failure = asError(error);
      steps.push({ nodeId: node.id, status: "failed", attempt: 1, input: nodeInput, error: failure,
        startedAt: stepStartedAt, finishedAt: now().toISOString() });
      for (const skippedNode of ordered.slice(index + 1)) {
        const skippedAt = now().toISOString();
        steps.push({ nodeId: skippedNode.id, status: "skipped", attempt: 0,
          startedAt: skippedAt, finishedAt: skippedAt });
      }
      return { executionId, workflowId: definition.workflowId, workflowVersionId: definition.id,
        status: "failed", error: failure, steps, startedAt, finishedAt: now().toISOString() };
    }
  }
  return { executionId, workflowId: definition.workflowId, workflowVersionId: definition.id,
    status: "succeeded", output: lastOutput ?? input, steps, startedAt, finishedAt: now().toISOString() };
}
