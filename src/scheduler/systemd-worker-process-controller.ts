import { execFile } from "node:child_process";
import type { WorkerProcessController, WorkerProcessObservation } from "./worker-recovery-supervisor.ts";

export type SystemdCommandRunner = (
  executable: string,
  args: string[],
  timeoutMs: number,
) => Promise<string>;

export interface SystemdWorkerProcessControllerOptions {
  /** Explicit allowlist from Toloou worker IDs to systemd service units. */
  unitByWorkerId: Record<string, string>;
  /** Injectable command boundary for tests; production uses execFile without a shell. */
  commandRunner?: SystemdCommandRunner;
  executable?: string;
  userMode?: boolean;
  commandTimeoutMs?: number;
  startupTimeoutMs?: number;
  pollIntervalMs?: number;
  workerLeaseMs?: number;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}

interface SystemdUnitSnapshot {
  loadState: string;
  activeState: string;
  subState: string;
  mainPid: number;
  invocationId: string;
  execMainStartTimestamp: string;
}

const INVOCATION_ID_PATTERN = /^[a-f0-9]{32}$/i;
const UNIT_NAME_PATTERN = /^[A-Za-z0-9_.@:-]+\.service$/;

function defaultCommandRunner(
  executable: string,
  args: string[],
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(executable, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

function parseProperties(output: string): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    properties[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return properties;
}

function toIsoTimestamp(value: string, fallback: () => Date): string {
  const parsed = Date.parse(value);
  const date = Number.isFinite(parsed) ? new Date(parsed) : fallback();
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new TypeError("The system clock did not return a valid date.");
  }
  return date.toISOString();
}

function isRunning(snapshot: SystemdUnitSnapshot): boolean {
  return snapshot.loadState === "loaded"
    && snapshot.activeState === "active"
    && snapshot.mainPid > 0;
}

function isConfirmedStopped(snapshot: SystemdUnitSnapshot): boolean {
  return snapshot.loadState === "loaded"
    && (snapshot.activeState === "inactive" || snapshot.activeState === "failed")
    && snapshot.mainPid === 0;
}

/**
 * Linux host adapter backed by systemd. The unit mapping is an explicit
 * allowlist, commands never pass through a shell, and recovery uses the start
 * operation rather than restart: a repeated start is harmless if another
 * controller already brought the unit up.
 *
 * The worker process must use process.env.INVOCATION_ID as its registry
 * instanceId. systemd assigns a fresh ID to each service activation.
 */
export class SystemdWorkerProcessController implements WorkerProcessController {
  private readonly units: Map<string, string>;
  private readonly commandRunner: SystemdCommandRunner;
  private readonly executable: string;
  private readonly userMode: boolean;
  private readonly commandTimeoutMs: number;
  private readonly startupTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly workerLeaseMs: number;
  private readonly now: () => Date;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(options: SystemdWorkerProcessControllerOptions) {
    if (!options || !options.unitByWorkerId || typeof options.unitByWorkerId !== "object"
      || Array.isArray(options.unitByWorkerId)) {
      throw new TypeError("unitByWorkerId must be an explicit worker-to-unit mapping.");
    }

    this.units = new Map();
    for (const [workerId, unitName] of Object.entries(options.unitByWorkerId)) {
      if (!workerId.trim() || workerId.length > 128 || /[\u0000-\u001f\u007f]/.test(workerId)) {
        throw new TypeError("Worker IDs in the systemd mapping must be valid identifiers.");
      }
      if (typeof unitName !== "string" || !UNIT_NAME_PATTERN.test(unitName)) {
        throw new TypeError("Invalid systemd service unit for worker " + workerId + ".");
      }
      this.units.set(workerId, unitName);
    }
    if (this.units.size === 0) throw new TypeError("At least one systemd worker unit must be configured.");

    this.commandRunner = options.commandRunner ?? defaultCommandRunner;
    this.executable = options.executable ?? "systemctl";
    if (!this.executable.trim()) throw new TypeError("executable must be non-empty.");
    this.userMode = options.userMode ?? false;
    if (typeof this.userMode !== "boolean") throw new TypeError("userMode must be a boolean.");

    this.commandTimeoutMs = options.commandTimeoutMs ?? 5_000;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 30_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.workerLeaseMs = options.workerLeaseMs ?? 15_000;
    if (!Number.isInteger(this.commandTimeoutMs) || this.commandTimeoutMs < 100 || this.commandTimeoutMs > 60_000) {
      throw new RangeError("commandTimeoutMs must be between 100 and 60000.");
    }
    if (!Number.isInteger(this.startupTimeoutMs) || this.startupTimeoutMs < 1_000 || this.startupTimeoutMs > 300_000) {
      throw new RangeError("startupTimeoutMs must be between 1000 and 300000.");
    }
    if (!Number.isInteger(this.pollIntervalMs) || this.pollIntervalMs < 10 || this.pollIntervalMs > 10_000) {
      throw new RangeError("pollIntervalMs must be between 10 and 10000.");
    }
    if (!Number.isInteger(this.workerLeaseMs) || this.workerLeaseMs < 1_000 || this.workerLeaseMs > 86_400_000) {
      throw new RangeError("workerLeaseMs must be between 1000 and 86400000.");
    }

    this.now = options.now ?? (() => new Date());
    this.sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  private resolveUnit(workerId: string): string {
    const unit = this.units.get(workerId);
    if (!unit) throw new Error("No systemd unit is allowlisted for worker " + workerId + ".");
    return unit;
  }

  private async runSystemctl(args: string[]): Promise<string> {
    const scopedArgs = this.userMode ? ["--user", ...args] : args;
    return this.commandRunner(this.executable, scopedArgs, this.commandTimeoutMs);
  }

  private async readSnapshot(workerId: string): Promise<SystemdUnitSnapshot> {
    const unit = this.resolveUnit(workerId);
    const output = await this.runSystemctl([
      "show",
      "--no-pager",
      "--property=LoadState",
      "--property=ActiveState",
      "--property=SubState",
      "--property=MainPID",
      "--property=InvocationID",
      "--property=ExecMainStartTimestamp",
      unit,
    ]);
    const properties = parseProperties(output);
    const mainPid = /^\d+$/.test(properties.MainPID ?? "") ? Number(properties.MainPID) : Number.NaN;
    if (!Number.isSafeInteger(mainPid) || mainPid < 0) {
      throw new Error("systemd returned an invalid MainPID property.");
    }
    return {
      loadState: properties.LoadState ?? "",
      activeState: properties.ActiveState ?? "",
      subState: properties.SubState ?? "",
      mainPid,
      invocationId: properties.InvocationID ?? "",
      execMainStartTimestamp: properties.ExecMainStartTimestamp ?? "",
    };
  }

  async inspect(options: { workerId: string; instanceId: string }): Promise<WorkerProcessObservation> {
    if (!options || typeof options.workerId !== "string" || !options.workerId.trim()
      || typeof options.instanceId !== "string" || !options.instanceId.trim()) {
      throw new TypeError("workerId and instanceId are required.");
    }
    const snapshot = await this.readSnapshot(options.workerId);
    if (isRunning(snapshot)) return "running";
    if (isConfirmedStopped(snapshot)) return "not_running";
    return "unknown";
  }

  async restart(options: {
    workerId: string;
    previousInstanceId: string;
    recoveryKey: string;
  }): Promise<
    | { status: "started"; instanceId: string; startedAt: string; leaseMs: number }
    | { status: "failed"; reason: string }
  > {
    if (!options || typeof options.workerId !== "string" || !options.workerId.trim()
      || typeof options.previousInstanceId !== "string" || !options.previousInstanceId.trim()
      || options.recoveryKey !== "worker-recovery:" + options.workerId + ":" + options.previousInstanceId) {
      throw new TypeError("A matching worker identity and stable recoveryKey are required.");
    }

    let before: SystemdUnitSnapshot;
    try {
      before = await this.readSnapshot(options.workerId);
    } catch (error) {
      return { status: "failed", reason: error instanceof Error ? error.message : "Could not inspect systemd service." };
    }
    if (!isConfirmedStopped(before)) {
      return { status: "failed", reason: "Service is not conclusively inactive; refusing to start or interrupt it." };
    }

    try {
      // start is intentionally used instead of restart; repeated calls do not
      // terminate a service that another recovery attempt already started.
      await this.runSystemctl(["start", this.resolveUnit(options.workerId)]);
    } catch (error) {
      return { status: "failed", reason: error instanceof Error ? error.message : "systemd start failed." };
    }

    const deadline = Date.now() + this.startupTimeoutMs;
    while (true) {
      let current: SystemdUnitSnapshot;
      try {
        current = await this.readSnapshot(options.workerId);
      } catch (error) {
        return { status: "failed", reason: error instanceof Error ? error.message : "Could not verify the started service." };
      }

      if (isRunning(current)) {
        if (!INVOCATION_ID_PATTERN.test(current.invocationId)
          || current.invocationId === options.previousInstanceId) {
          return { status: "failed", reason: "systemd did not expose a fresh invocation identity for the new worker." };
        }
        let observedAt: Date;
        try {
          observedAt = this.now();
        } catch {
          return { status: "failed", reason: "Could not read the host clock after service start." };
        }
        const startedAt = toIsoTimestamp(current.execMainStartTimestamp, () => observedAt);
        return {
          status: "started",
          instanceId: current.invocationId,
          startedAt,
          leaseMs: this.workerLeaseMs,
        };
      }

      if (current.loadState !== "loaded"
        || current.activeState === "inactive" || current.activeState === "failed"
        || Date.now() >= deadline) {
        return { status: "failed", reason: "systemd service did not become active (state="
          + (current.activeState || "unknown") + ", subState=" + (current.subState || "unknown") + ")." };
      }
      await this.sleep(this.pollIntervalMs);
    }
  }
}
