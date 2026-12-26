import type { JsonValue, WorkflowDefinition, WorkflowNode, ExecutionStepStatus } from "../domain/workflow.ts";

export type EngineExecutionStatus = "succeeded" | "failed" | "cancelled";
export interface NodeExecutionContext {
  executionId: string;
  node: WorkflowNode;
  input: JsonValue;
  inputsByNode: Readonly<Record<string, JsonValue>>;
  /** Cooperative cancellation signal; handlers must stop their own side effects when aborted. */
  signal?: AbortSignal;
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
  /** Previously persisted successful/skipped steps to restore after a process restart. */
  resumeFrom?: readonly EngineStepResult[];
  signal?: AbortSignal;
  onStepStarted?: (step: Omit<EngineStepResult, "finishedAt" | "output" | "error">) => void | Promise<void>;
  onStepCompleted?: (step: EngineStepResult) => void | Promise<void>;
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
    throw new WorkflowPlanError("Workflow contains a cycle; loop execution is not supported by this engine version.");
  }
  return ordered;
}
function asError(error: unknown): { code: string; message: string } {
  if (error instanceof Error) return { code: "node_execution_failed", message: error.message };
  return { code: "node_execution_failed", message: "Node execution failed with an unknown error." };
}
function positiveInteger(value: JsonValue | undefined, fallback: number, maximum: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1
    ? Math.min(value, maximum) : fallback;
}
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("Node execution timed out."), { code: "node_timeout" })), timeoutMs);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}
/** In-process DAG executor with conditional routing, bounded retries and timeouts. */
export async function executeWorkflow(options: ExecuteWorkflowOptions): Promise<EngineExecutionResult> {
  const { executionId, definition, input, handlers = new Map() } = options;
  const now = options.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const ordered = topologicalOrder(definition);
  const incoming = new Map(definition.nodes.map((node) => [node.id, [] as string[]]));
  const outgoing = new Map(definition.nodes.map((node) => [node.id, [] as typeof definition.edges]));
  for (const edge of definition.edges) {
    incoming.get(edge.targetNodeId)!.push(edge.sourceNodeId);
    outgoing.get(edge.sourceNodeId)!.push(edge);
  }
  const outputs = new Map<string, JsonValue>();
  const branchChoices = new Map<string, boolean>();
  const steps: EngineStepResult[] = [];
  const skipped = new Set<string>();
  const restored = new Map<string, EngineStepResult>();
  for (const step of options.resumeFrom ?? []) {
    if (!definition.nodes.some((node) => node.id === step.nodeId) || restored.has(step.nodeId)) {
      throw new WorkflowPlanError("Resume checkpoint contains an unknown or duplicate node.");
    }
    if (step.status !== "succeeded" && step.status !== "skipped") {
      throw new WorkflowPlanError("Only successful or skipped nodes can be restored automatically.");
    }
    restored.set(step.nodeId, step);
  }
  let lastOutput: JsonValue | undefined;
  for (const node of ordered) {
    const parents = incoming.get(node.id)!;
    const inactiveParents = parents.filter((parentId) => {
      if (skipped.has(parentId)) return true;
      const parentChoice = branchChoices.get(parentId);
      if (parentChoice === undefined) return false;
      const connectingEdge = outgoing.get(parentId)!.find((edge) => edge.targetNodeId === node.id);
      if (!connectingEdge || connectingEdge.sourceHandle === undefined) return false;
      const handle = connectingEdge.sourceHandle.toLowerCase();
      if (handle === "true" || handle === "yes") return !parentChoice;
      if (handle === "false" || handle === "no") return parentChoice;
      return false;
    });
    const previous = restored.get(node.id);
    if (previous) {
      if (previous.status === "skipped") {
        if (inactiveParents.length === 0) {
          throw new WorkflowPlanError('Saved skipped node "' + node.id + '" is not skipped by the restored branch state.');
        }
        skipped.add(node.id);
      } else {
        if (inactiveParents.length > 0 || previous.output === undefined) {
          throw new WorkflowPlanError('Saved successful node "' + node.id + '" has inconsistent branch state or no output.');
        }
        outputs.set(node.id, previous.output);
        lastOutput = previous.output;
        if (node.kind === "condition") {
          if (typeof previous.output !== "boolean") {
            throw new WorkflowPlanError('Saved condition node "' + node.id + '" has a non-boolean output.');
          }
          branchChoices.set(node.id, previous.output);
        }
      }
      steps.push(previous);
      continue;
    }
    if (inactiveParents.length > 0) {
      skipped.add(node.id);
      const at = now().toISOString();
      const skippedStep = { nodeId: node.id, status: "skipped" as const, attempt: 0, startedAt: at, finishedAt: at };
      steps.push(skippedStep);
      await options.onStepCompleted?.(skippedStep);
      continue;
    }
    const parentIds = parents;
    const inputsByNode: Record<string, JsonValue> = {};
    for (const parentId of parentIds) {
      const parentOutput = outputs.get(parentId);
      if (parentOutput !== undefined) inputsByNode[parentId] = parentOutput;
    }
    const nodeInput: JsonValue = parentIds.length === 0 ? input
      : parentIds.length === 1 ? inputsByNode[parentIds[0]] : inputsByNode;
    const nodeEdges = outgoing.get(node.id)!;
    const activeEdges = nodeEdges.filter((edge) => {
      const choice = branchChoices.get(node.id);
      if (choice === undefined || edge.sourceHandle === undefined) return true;
      const handle = edge.sourceHandle.toLowerCase();
      if (handle === "true" || handle === "yes") return choice;
      if (handle === "false" || handle === "no") return !choice;
      return true;
    });
    if (node.kind === "condition" && activeEdges.length !== nodeEdges.length) {
      for (const edge of nodeEdges) if (!activeEdges.includes(edge)) skipped.add(edge.targetNodeId);
    }
    const stepStartedAt = now().toISOString();
    const maxAttempts = positiveInteger(node.parameters.maxAttempts, 1, 10);
    const timeoutMs = positiveInteger(node.parameters.timeoutMs, 0, 300000);
    await options.onStepStarted?.({ nodeId: node.id, status: "running", attempt: 1, input: nodeInput, startedAt: stepStartedAt });
    let attempt = 0;
    let output: JsonValue | undefined;
    let failure: { code: string; message: string } | undefined;
    let cancelled = false;
    while (attempt < maxAttempts && !options.signal?.aborted) {
      attempt += 1;
      try {
        if (node.kind === "trigger") output = nodeInput;
        else {
          const handler = handlers.get(node.type);
          if (!handler) throw new Error('No executor registered for node type "' + node.type + '".');
          const pending = Promise.resolve(handler({ executionId, node, input: nodeInput, inputsByNode, signal: options.signal }));
          output = await withTimeout(pending, timeoutMs);
        }
        failure = undefined;
        break;
      } catch (error) {
        if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
          cancelled = true;
          failure = { code: "workflow_cancelled", message: "Workflow execution was cancelled." };
          break;
        }
        failure = asError(error);
        if (attempt < maxAttempts) await Promise.resolve();
      }
    }
    if (options.signal?.aborted) {
      cancelled = true;
      failure = { code: "workflow_cancelled", message: "Workflow execution was cancelled." };
    }
    if (cancelled) {
      const result = { nodeId: node.id, status: "cancelled" as const, attempt, input: nodeInput,
        error: failure!, startedAt: stepStartedAt, finishedAt: now().toISOString() };
      steps.push(result);
      await options.onStepCompleted?.(result);
      for (const later of ordered) {
        if (later.id !== node.id && !steps.some((step) => step.nodeId === later.id)) {
          skipped.add(later.id);
          const at = now().toISOString();
          const skippedStep = { nodeId: later.id, status: "skipped" as const, attempt: 0, startedAt: at, finishedAt: at };
          steps.push(skippedStep);
          await options.onStepCompleted?.(skippedStep);
        }
      }
      return { executionId, workflowId: definition.workflowId, workflowVersionId: definition.id,
        status: "cancelled", error: failure, steps, startedAt, finishedAt: now().toISOString() };
    }
    if (failure) {
      for (const edge of nodeEdges) skipped.add(edge.targetNodeId);
      const result = { nodeId: node.id, status: "failed" as const, attempt, input: nodeInput,
        error: failure, startedAt: stepStartedAt, finishedAt: now().toISOString() };
      steps.push(result);
      await options.onStepCompleted?.(result);
      for (const later of ordered) {
        if (later.id !== node.id && !steps.some((step) => step.nodeId === later.id)) {
          skipped.add(later.id);
          const at = now().toISOString();
          const skippedStep = { nodeId: later.id, status: "skipped" as const, attempt: 0, startedAt: at, finishedAt: at };
          steps.push(skippedStep);
          await options.onStepCompleted?.(skippedStep);
        }
      }
      return { executionId, workflowId: definition.workflowId, workflowVersionId: definition.id,
        status: "failed", error: failure, steps, startedAt, finishedAt: now().toISOString() };
    }
    outputs.set(node.id, output!);
    lastOutput = output;
    if (node.kind === "condition") {
      if (typeof output !== "boolean") {
        const error = { code: "invalid_condition_output", message: "Condition node handler must return a boolean." };
        const failedStep = { nodeId: node.id, status: "failed" as const, attempt, input: nodeInput, error,
          startedAt: stepStartedAt, finishedAt: now().toISOString() };
        steps.push(failedStep);
        await options.onStepCompleted?.(failedStep);
        return { executionId, workflowId: definition.workflowId, workflowVersionId: definition.id,
          status: "failed", error, steps, startedAt, finishedAt: now().toISOString() };
      }
      branchChoices.set(node.id, output);
    }
    const completedStep = { nodeId: node.id, status: "succeeded" as const, attempt, input: nodeInput, output: output!,
      startedAt: stepStartedAt, finishedAt: now().toISOString() };
    steps.push(completedStep);
    await options.onStepCompleted?.(completedStep);
  }
  return { executionId, workflowId: definition.workflowId, workflowVersionId: definition.id,
    status: "succeeded", output: lastOutput ?? input, steps, startedAt, finishedAt: now().toISOString() };
}
