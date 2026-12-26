export const AGENT_PERMISSION_SCHEMA_VERSION = 1 as const;

export type AgentAccessLevel = "minimal" | "limited" | "standard" | "expanded" | "autonomous" | "owner_delegated";
export const AGENT_PERMISSIONS = [
  "workspace:read","workspace:write","workspace:execute","browser:read","browser:navigate",
  "internet:read","internet:write","phone:contacts.read","phone:sms.read","phone:sms.send",
  "phone:calls.read","phone:calls.answer","phone:calls.initiate","phone:media.read",
  "phone:camera.capture","phone:microphone.capture","phone:location.read","phone:notifications.manage",
  "phone:settings.read","phone:settings.write","social:read","social:publish","email:read","email:send",
  "finance:transactions.read","finance:payment.create","projects:create","agents:create","agents:manage",
  "secrets:use","audit:read",
] as const;
export type AgentPermission = typeof AGENT_PERMISSIONS[number];

export interface AgentPermissionGrant {
  permission: AgentPermission;
  resourceId: string;
  grantedBy: "owner";
  grantedAt: string;
  expiresAt?: string;
}
export interface AgentPermissionProfile {
  schemaVersion: typeof AGENT_PERMISSION_SCHEMA_VERSION;
  agentId: string;
  accessLevel: AgentAccessLevel;
  projectIds: string[];
  grants: AgentPermissionGrant[];
  deniedPermissions: AgentPermission[];
  devicePermissions: Partial<Record<AgentPermission, boolean>>;
  version: number;
}
export interface AgentPermissionRequest {
  schemaVersion: typeof AGENT_PERMISSION_SCHEMA_VERSION;
  requestId: string;
  agentId: string;
  projectId: string;
  resourceId: string;
  permission: AgentPermission;
  now: string;
  ownerApproval?: { approvalId: string; requestId: string; approvedBy: "owner"; approvedAt: string };
}
export type AgentPermissionDecisionReason =
  | "allowed" | "invalid_request" | "profile_not_found" | "agent_mismatch"
  | "project_out_of_scope" | "explicitly_denied" | "permission_not_granted"
  | "grant_expired" | "device_permission_missing" | "owner_approval_required"
  | "owner_approval_mismatch" | "owner_or_platform_boundary";
export interface AgentPermissionDecision {
  schemaVersion: typeof AGENT_PERMISSION_SCHEMA_VERSION;
  requestId: string;
  decision: "allow" | "deny";
  reason: AgentPermissionDecisionReason;
  decidedAt: string;
  profileVersion?: number;
}

const PROFILE_PERMISSIONS: Record<AgentAccessLevel, ReadonlySet<AgentPermission>> = {
  minimal: new Set(["workspace:read","browser:read"]),
  limited: new Set(["workspace:read","browser:read","browser:navigate","internet:read"]),
  standard: new Set(["workspace:read","workspace:write","workspace:execute","browser:read","browser:navigate","internet:read"]),
  expanded: new Set(["workspace:read","workspace:write","workspace:execute","browser:read","browser:navigate","internet:read","internet:write","phone:contacts.read","phone:sms.read","phone:calls.read","phone:media.read","social:read","email:read","projects:create"]),
  autonomous: new Set(["workspace:read","workspace:write","workspace:execute","browser:read","browser:navigate","internet:read","internet:write","phone:contacts.read","phone:sms.read","phone:sms.send","phone:calls.read","phone:calls.answer","phone:calls.initiate","phone:media.read","phone:camera.capture","phone:microphone.capture","phone:location.read","phone:notifications.manage","social:read","social:publish","email:read","email:send","projects:create","agents:create"]),
  owner_delegated: new Set(AGENT_PERMISSIONS.filter((permission) => ![
    "phone:settings.write","finance:payment.create","agents:manage","secrets:use","audit:read",
  ].includes(permission))),
};
const DEVICE_PERMISSIONS = new Set<AgentPermission>([
  "phone:contacts.read","phone:sms.read","phone:sms.send","phone:calls.read","phone:calls.answer",
  "phone:calls.initiate","phone:media.read","phone:camera.capture","phone:microphone.capture",
  "phone:location.read","phone:notifications.manage","phone:settings.read","phone:settings.write",
]);
const APPROVAL_REQUIRED = new Set<AgentPermission>([
  "phone:sms.send","phone:calls.initiate","phone:camera.capture","phone:microphone.capture",
  "phone:location.read","phone:settings.write","social:publish","email:send",
  "finance:payment.create","secrets:use","agents:manage",
]);
const OWNER_OR_PLATFORM_BOUNDARY = new Set<AgentPermission>([
  "phone:settings.write","agents:manage","secrets:use","audit:read",
]);
const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
function validIso(value: unknown): value is string {
  if (typeof value !== "string" || !value.endsWith("Z")) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}
function isPermission(value: unknown): value is AgentPermission {
  return typeof value === "string" && (AGENT_PERMISSIONS as readonly string[]).includes(value);
}
function validProfile(profile: AgentPermissionProfile): boolean {
  if (!profile || profile.schemaVersion !== AGENT_PERMISSION_SCHEMA_VERSION || !nonEmpty(profile.agentId)
    || !["minimal","limited","standard","expanded","autonomous","owner_delegated"].includes(profile.accessLevel)
    || !Array.isArray(profile.projectIds) || !profile.projectIds.every(nonEmpty)
    || !Array.isArray(profile.grants) || !Array.isArray(profile.deniedPermissions)
    || !profile.deniedPermissions.every(isPermission) || !profile.devicePermissions
    || typeof profile.devicePermissions !== "object" || !Number.isSafeInteger(profile.version) || profile.version < 1) return false;
  return profile.grants.every((grant) => !!grant && isPermission(grant.permission) && nonEmpty(grant.resourceId)
    && grant.grantedBy === "owner" && validIso(grant.grantedAt)
    && (grant.expiresAt === undefined || validIso(grant.expiresAt))
    && (grant.expiresAt === undefined || Date.parse(grant.expiresAt) > Date.parse(grant.grantedAt)))
    && Object.entries(profile.devicePermissions).every(([permission, granted]) => isPermission(permission) && typeof granted === "boolean");
}
function result(request: AgentPermissionRequest, allowed: boolean, reason: AgentPermissionDecisionReason, profile?: AgentPermissionProfile): AgentPermissionDecision {
  return {
    schemaVersion: AGENT_PERMISSION_SCHEMA_VERSION,
    requestId: nonEmpty(request?.requestId) ? request.requestId : "invalid",
    decision: allowed ? "allow" : "deny",
    reason,
    decidedAt: validIso(request?.now) ? request.now : new Date(0).toISOString(),
    ...(profile ? { profileVersion: profile.version } : {}),
  };
}
export function createAgentPermissionProfile(options: { agentId: string; accessLevel?: AgentAccessLevel; projectIds: string[] }): AgentPermissionProfile {
  if (!options || !nonEmpty(options.agentId) || !Array.isArray(options.projectIds) || options.projectIds.length === 0 || !options.projectIds.every(nonEmpty)) {
    throw new TypeError("Agent ID and at least one valid project ID are required.");
  }
  return {
    schemaVersion: AGENT_PERMISSION_SCHEMA_VERSION, agentId: options.agentId,
    accessLevel: options.accessLevel ?? "minimal", projectIds: [...new Set(options.projectIds)],
    grants: [], deniedPermissions: [], devicePermissions: {}, version: 1,
  };
}
/** Every action is checked at the enforcement point; OS grants are never inferred from agent profiles. */
export function evaluateAgentPermission(profile: AgentPermissionProfile, request: AgentPermissionRequest): AgentPermissionDecision {
  if (!request || request.schemaVersion !== AGENT_PERMISSION_SCHEMA_VERSION || !nonEmpty(request.requestId)
    || !nonEmpty(request.agentId) || !nonEmpty(request.projectId) || !nonEmpty(request.resourceId)
    || !isPermission(request.permission) || !validIso(request.now)) return result(request, false, "invalid_request");
  if (!profile || !validProfile(profile)) return result(request, false, "profile_not_found");
  if (profile.agentId !== request.agentId) return result(request, false, "agent_mismatch", profile);
  if (!profile.projectIds.includes(request.projectId)) return result(request, false, "project_out_of_scope", profile);
  if (profile.deniedPermissions.includes(request.permission)) return result(request, false, "explicitly_denied", profile);
  if (OWNER_OR_PLATFORM_BOUNDARY.has(request.permission)) return result(request, false, "owner_or_platform_boundary", profile);

  const profileAllows = PROFILE_PERMISSIONS[profile.accessLevel].has(request.permission);
  const grant = profile.grants.find((item) => item.permission === request.permission
    && (item.resourceId === "*" || item.resourceId === request.resourceId));
  const grantActive = grant !== undefined && Date.parse(grant.grantedAt) <= Date.parse(request.now) && (!grant.expiresAt || Date.parse(request.now) < Date.parse(grant.expiresAt));
  if (!profileAllows && !grantActive) {
    return result(request, false, grant?.expiresAt && Date.parse(request.now) >= Date.parse(grant.expiresAt)
      ? "grant_expired" : "permission_not_granted", profile);
  }
  if (DEVICE_PERMISSIONS.has(request.permission) && profile.devicePermissions[request.permission] !== true) {
    return result(request, false, "device_permission_missing", profile);
  }
  if (APPROVAL_REQUIRED.has(request.permission)) {
    const approval = request.ownerApproval;
    if (!approval) return result(request, false, "owner_approval_required", profile);
    if (approval.approvedBy !== "owner" || approval.requestId !== request.requestId || !nonEmpty(approval.approvalId)
      || !validIso(approval.approvedAt) || Date.parse(approval.approvedAt) > Date.parse(request.now)) {
      return result(request, false, "owner_approval_mismatch", profile);
    }
  }
  return result(request, true, "allowed", profile);
}
