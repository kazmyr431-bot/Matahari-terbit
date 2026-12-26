/**
 * Toloou workflow domain contracts.
 *
 * These contracts are independently designed for Toloou. They define data
 * boundaries only; persistence and execution are intentionally out of scope.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type ProjectId = string;
export type WorkflowId = string;
export type WorkflowVersionId = string;
export type NodeId = string;
export type EdgeId = string;
export type TriggerId = string;
export type CredentialRefId = string;
export type ExecutionId = string;
export type ExecutionStepId = string;
export type EventId = string;

export interface Project {
  id: ProjectId;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export type WorkflowLifecycle = "draft" | "published" | "archived";

export interface Workflow {
  id: WorkflowId;
  projectId: ProjectId;
  name: string;
  description?: string;
  lifecycle: WorkflowLifecycle;
  draftVersionId: WorkflowVersionId;
  publishedVersionId?: WorkflowVersionId;
  createdAt: string;
  updatedAt: string;
}

export type WorkflowNodeKind =
  | "trigger"
  | "action"
  | "condition"
  | "transform"
  | "agent"
  | "wait"
  | "subworkflow"
  | "output";

export interface WorkflowNode {
  id: NodeId;
  kind: WorkflowNodeKind;
  type: string;
  typeVersion: number;
  name: string;
  parameters: Record<string, JsonValue>;
  position?: { x: number; y: number };
}

export interface WorkflowEdge {
  id: EdgeId;
  sourceNodeId: NodeId;
  targetNodeId: NodeId;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
}

export type TriggerKind = "manual" | "schedule" | "webhook" | "event" | "poll";

export interface WorkflowTrigger {
  id: TriggerId;
  kind: TriggerKind;
  nodeId: NodeId;
  enabled: boolean;
  configuration: Record<string, JsonValue>;
}

export interface CredentialReference {
  id: CredentialRefId;
  projectId: ProjectId;
  provider: string;
  displayName: string;
  secretRef: string;
  scopes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowActorRef {
  kind: "human" | "agent" | "system";
  id: string;
}

export type WorkflowPermission =
  | "create" | "edit" | "validate" | "publish" | "activate"
  | "deactivate" | "execute" | "cancel" | "inspect";

export interface WorkflowAccessPolicy {
  human: WorkflowPermission[];
  agent: WorkflowPermission[];
  system: WorkflowPermission[];
  requireHumanApprovalFor: WorkflowPermission[];
}

export interface WorkflowDefinition {
  id: WorkflowVersionId;
  workflowId: WorkflowId;
  version: number;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  triggers: WorkflowTrigger[];
  createdAt: string;
  createdBy: WorkflowActorRef;
}

export type ExecutionStatus =
  | "queued"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface WorkflowExecution {
  id: ExecutionId;
  projectId: ProjectId;
  workflowId: WorkflowId;
  workflowVersionId: WorkflowVersionId;
  status: ExecutionStatus;
  triggerKind: TriggerKind;
  idempotencyKey?: string;
  requestedBy: WorkflowActorRef;
  input: JsonValue;
  output?: JsonValue;
  error?: { code: string; message: string };
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
}

export type ExecutionStepStatus =
  | "pending"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "skipped";

export interface ExecutionStep {
  id: ExecutionStepId;
  executionId: ExecutionId;
  nodeId: NodeId;
  status: ExecutionStepStatus;
  attempt: number;
  input?: JsonValue;
  output?: JsonValue;
  error?: { code: string; message: string };
  startedAt?: string;
  finishedAt?: string;
}

export interface DomainEvent<TPayload extends JsonValue = JsonValue> {
  id: EventId;
  projectId: ProjectId;
  type: string;
  aggregateId: string;
  occurredAt: string;
  payload: TPayload;
  correlationId?: string;
  causationId?: string;
}

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

const NODE_KINDS = new Set<WorkflowNodeKind>([
  "trigger", "action", "condition", "transform", "agent", "wait", "subworkflow", "output",
]);
const TRIGGER_KINDS = new Set<TriggerKind>(["manual", "schedule", "webhook", "event", "poll"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (isRecord(value)) return Object.values(value).every(isJsonValue);
  return false;
}

export function validateWorkflowDefinition(
  value: unknown,
  options: { requireTrigger?: boolean } = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, code: string, message: string) => issues.push({ path, code, message });

  if (!isRecord(value)) {
    return [{ path: "$", code: "invalid_type", message: "Workflow definition must be an object." }];
  }

  for (const key of ["id", "workflowId"] as const) {
    if (!isNonEmptyString(value[key])) add(key, "required", `${key} must be a non-empty string.`);
  }
  if (!Number.isInteger(value.version) || (value.version as number) < 1) {
    add("version", "invalid_version", "Version must be a positive integer.");
  }
  if (!isIsoDate(value.createdAt)) add("createdAt", "invalid_datetime", "createdAt must be an ISO-8601 datetime.");
  if (!isRecord(value.createdBy)
    || !["human", "agent", "system"].includes(String(value.createdBy.kind))
    || !isNonEmptyString(value.createdBy.id)) {
    add("createdBy", "invalid_actor", "createdBy must identify a human, agent, or system actor.");
  }
  if (!Array.isArray(value.nodes)) add("nodes", "invalid_type", "nodes must be an array.");
  if (!Array.isArray(value.edges)) add("edges", "invalid_type", "edges must be an array.");
  if (!Array.isArray(value.triggers)) add("triggers", "invalid_type", "triggers must be an array.");
  if (!Array.isArray(value.nodes) || !Array.isArray(value.edges) || !Array.isArray(value.triggers)) {
    return issues;
  }

  const nodeIds = new Set<string>();
  value.nodes.forEach((rawNode, index) => {
    const path = `nodes[${index}]`;
    if (!isRecord(rawNode)) {
      add(path, "invalid_type", "Node must be an object.");
      return;
    }
    if (!isNonEmptyString(rawNode.id)) add(`${path}.id`, "required", "Node id is required.");
    else if (nodeIds.has(rawNode.id)) add(`${path}.id`, "duplicate_id", "Node ids must be unique.");
    else nodeIds.add(rawNode.id);

    if (!NODE_KINDS.has(rawNode.kind as WorkflowNodeKind)) add(`${path}.kind`, "invalid_kind", "Unsupported node kind.");
    if (!isNonEmptyString(rawNode.type)) add(`${path}.type`, "required", "Node type is required.");
    if (!Number.isInteger(rawNode.typeVersion) || (rawNode.typeVersion as number) < 1) {
      add(`${path}.typeVersion`, "invalid_version", "Node typeVersion must be a positive integer.");
    }
    if (!isNonEmptyString(rawNode.name)) add(`${path}.name`, "required", "Node name is required.");
    if (!isRecord(rawNode.parameters) || !isJsonValue(rawNode.parameters)) {
      add(`${path}.parameters`, "invalid_parameters", "Node parameters must be a JSON object.");
    }
    if (rawNode.position !== undefined && (!isRecord(rawNode.position)
      || typeof rawNode.position.x !== "number" || !Number.isFinite(rawNode.position.x)
      || typeof rawNode.position.y !== "number" || !Number.isFinite(rawNode.position.y))) {
      add(`${path}.position`, "invalid_position", "Node position must contain finite x and y numbers.");
    }
  });

  const edgeIds = new Set<string>();
  value.edges.forEach((rawEdge, index) => {
    const path = `edges[${index}]`;
    if (!isRecord(rawEdge)) {
      add(path, "invalid_type", "Edge must be an object.");
      return;
    }
    if (!isNonEmptyString(rawEdge.id)) add(`${path}.id`, "required", "Edge id is required.");
    else if (edgeIds.has(rawEdge.id)) add(`${path}.id`, "duplicate_id", "Edge ids must be unique.");
    else edgeIds.add(rawEdge.id);
    for (const endpoint of ["sourceNodeId", "targetNodeId"] as const) {
      if (!isNonEmptyString(rawEdge[endpoint])) {
        add(`${path}.${endpoint}`, "required", `${endpoint} is required.`);
      } else if (!nodeIds.has(rawEdge[endpoint])) {
        add(`${path}.${endpoint}`, "unknown_node", `${endpoint} must reference an existing node.`);
      }
    }
  });

  const triggerIds = new Set<string>();
  value.triggers.forEach((rawTrigger, index) => {
    const path = `triggers[${index}]`;
    if (!isRecord(rawTrigger)) {
      add(path, "invalid_type", "Trigger must be an object.");
      return;
    }
    if (!isNonEmptyString(rawTrigger.id)) add(`${path}.id`, "required", "Trigger id is required.");
    else if (triggerIds.has(rawTrigger.id)) add(`${path}.id`, "duplicate_id", "Trigger ids must be unique.");
    else triggerIds.add(rawTrigger.id);
    if (!TRIGGER_KINDS.has(rawTrigger.kind as TriggerKind)) add(`${path}.kind`, "invalid_kind", "Unsupported trigger kind.");
    if (!isNonEmptyString(rawTrigger.nodeId) || !nodeIds.has(rawTrigger.nodeId)) {
      add(`${path}.nodeId`, "unknown_node", "Trigger must reference an existing node.");
    }
    if (typeof rawTrigger.enabled !== "boolean") add(`${path}.enabled`, "invalid_type", "Trigger enabled must be boolean.");
    if (!isRecord(rawTrigger.configuration) || !isJsonValue(rawTrigger.configuration)) {
      add(`${path}.configuration`, "invalid_configuration", "Trigger configuration must be a JSON object.");
    }
  });

  if (options.requireTrigger && value.triggers.length === 0) {
    add("triggers", "trigger_required", "A publishable workflow must define at least one trigger.");
  }

  return issues;
}

export function assertWorkflowDefinition(
  value: unknown,
  options: { requireTrigger?: boolean } = {},
): asserts value is WorkflowDefinition {
  const issues = validateWorkflowDefinition(value, options);
  if (issues.length > 0) {
    throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
  }
}
