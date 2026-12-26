import { execFile } from "node:child_process";
import type { WorkerProcessController, WorkerProcessObservation } from "./worker-recovery-supervisor.ts";

export type DockerCommandRunner = (
  executable: string,
  args: string[],
  timeoutMs: number,
) => Promise<string>;

export interface DockerWorkerProcessControllerOptions {
  /** Explicit allowlist from logical Toloou worker IDs to container names/IDs. */
  containerByWorkerId: Record<string, string>;
  /** Injectable command boundary; production uses execFile without a shell. */
  commandRunner?: DockerCommandRunner;
  executable?: string;
  commandTimeoutMs?: number;
  startupTimeoutMs?: number;
  pollIntervalMs?: number;
  workerLeaseMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

interface DockerContainerState {
  Running: boolean;
  Status: string;
  StartedAt: string;
}

const CONTAINER_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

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

function parseState(output: string): DockerContainerState {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    throw new Error("Docker returned malformed container state.");
  }
  if (!value || typeof value !== "object") {
    throw new Error("Docker returned an invalid container state.");
  }
  const state = value as Record<string, unknown>;
  if (typeof state.Running !== "boolean"
    || typeof state.Status !== "string"
    || typeof state.StartedAt !== "string") {
    throw new Error("Docker container state is missing required fields.");
  }
  if (!Number.isFinite(Date.parse(state.StartedAt))) {
    throw new Error("Docker returned an invalid container start timestamp.");
  }
  return {
    Running: state.Running,
    Status: state.Status,
    StartedAt: state.StartedAt,
  };
}

function normalizedStartTime(value: string): string {
  return new Date(Date.parse(value)).toISOString();
}

/**
 * Docker Engine adapter for a pre-provisioned, explicitly allowlisted worker
 * container. It only starts an exited container; it never creates, removes,
 * stops, or reconfigures containers. The durable restart budget remains in
 * WorkerRecoverySupervisor, outside this adapter.
 *
 * The registry instanceId must be the normalized Docker State.StartedAt value.
 * This is a container-incarnation fence, not proof that the application is
 * ready; the worker must still register a healthy lease after boot.
 */
export class DockerWorkerProcessController implements WorkerProcessController {
  private readonly containers: Map<string, string>;
  private readonly commandRunner: DockerCommandRunner;
  private readonly executable: string;
  private readonly commandTimeoutMs: number;
  private readonly startupTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly workerLeaseMs: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(options: DockerWorkerProcessControllerOptions) {
    if (!options || !options.containerByWorkerId
      || typeof options.containerByWorkerId !== "object"
      || Array.isArray(options.containerByWorkerId)) {
      throw new TypeError("containerByWorkerId must be an explicit worker-to-container mapping.");
    }
    this.containers = new Map();
    for (const [workerId, containerRef] of Object.entries(options.containerByWorkerId)) {
      if (!workerId.trim() || workerId.length > 128
        || /[\u0000-\u001f\u007f]/.test(workerId)) {
        throw new TypeError("Worker IDs in the Docker mapping must be valid identifiers.");
      }
      if (typeof containerRef !== "string" || !CONTAINER_REF_PATTERN.test(containerRef)) {
        throw new TypeError("Invalid Docker container reference for worker " + workerId + ".");
      }
      this.containers.set(workerId, containerRef);
    }
    if (this.containers.size === 0) {
      throw new TypeError("At least one Docker worker container must be configured.");
    }

    this.commandRunner = options.commandRunner ?? defaultCommandRunner;
    this.executable = options.executable ?? "docker";
    if (!this.executable.trim()) throw new TypeError("executable must be non-empty.");
    this.commandTimeoutMs = options.commandTimeoutMs ?? 5_000;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 30_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.workerLeaseMs = options.workerLeaseMs ?? 15_000;
    if (!Number.isInteger(this.commandTimeoutMs)
      || this.commandTimeoutMs < 100 || this.commandTimeoutMs > 60_000) {
      throw new RangeError("commandTimeoutMs must be between 100 and 60000.");
    }
    if (!Number.isInteger(this.startupTimeoutMs)
      || this.startupTimeoutMs < 1_000 || this.startupTimeoutMs > 300_000) {
      throw new RangeError("startupTimeoutMs must be between 1000 and 300000.");
    }
    if (!Number.isInteger(this.pollIntervalMs)
      || this.pollIntervalMs < 10 || this.pollIntervalMs > 10_000) {
      throw new RangeError("pollIntervalMs must be between 10 and 10000.");
    }
    if (!Number.isInteger(this.workerLeaseMs)
      || this.workerLeaseMs < 1_000 || this.workerLeaseMs > 86_400_000) {
      throw new RangeError("workerLeaseMs must be between 1000 and 86400000.");
    }
    this.sleep = options.sleep
      ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  private resolveContainer(workerId: string): string {
    const container = this.containers.get(workerId);
    if (!container) throw new Error("No Docker container is allowlisted for worker " + workerId + ".");
    return container;
  }

  private async readState(workerId: string): Promise<DockerContainerState> {
    const container = this.resolveContainer(workerId);
    const output = await this.commandRunner(
      this.executable,
      ["inspect", "--format", "{{json .State}}", container],
      this.commandTimeoutMs,
    );
    return parseState(output);
  }

  async inspect(options: {
    workerId: string;
    instanceId: string;
  }): Promise<WorkerProcessObservation> {
    if (!options || typeof options.workerId !== "string" || !options.workerId.trim()
      || typeof options.instanceId !== "string" || !options.instanceId.trim()) {
      throw new TypeError("workerId and instanceId are required.");
    }
    const state = await this.readState(options.workerId);
    if (state.Running) return "running";
    if (state.Status === "exited" && normalizedStartTime(state.StartedAt) === options.instanceId) {
      return "not_running";
    }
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

    let before: DockerContainerState;
    try {
      before = await this.readState(options.workerId);
    } catch (error) {
      return {
        status: "failed",
        reason: error instanceof Error ? error.message : "Could not inspect Docker container.",
      };
    }
    if (before.Running || before.Status !== "exited"
      || normalizedStartTime(before.StartedAt) !== options.previousInstanceId) {
      return {
        status: "failed",
        reason: "Container is not the exact confirmed exited incarnation; refusing to start it.",
      };
    }

    try {
      // Start only: no create/restart/stop/remove or mutable container settings.
      await this.commandRunner(
        this.executable,
        ["start", this.resolveContainer(options.workerId)],
        this.commandTimeoutMs,
      );
    } catch (error) {
      return {
        status: "failed",
        reason: error instanceof Error ? error.message : "Docker start failed.",
      };
    }

    const deadline = Date.now() + this.startupTimeoutMs;
    while (true) {
      let current: DockerContainerState;
      try {
        current = await this.readState(options.workerId);
      } catch (error) {
        return {
          status: "failed",
          reason: error instanceof Error ? error.message : "Could not verify the started container.",
        };
      }
      if (current.Running) {
        const startedAt = normalizedStartTime(current.StartedAt);
        if (startedAt === options.previousInstanceId) {
          return { status: "failed", reason: "Docker did not expose a fresh container incarnation." };
        }
        return {
          status: "started",
          instanceId: startedAt,
          startedAt,
          leaseMs: this.workerLeaseMs,
        };
      }
      if (current.Status !== "restarting" && current.Status !== "created"
        || Date.now() >= deadline) {
        return {
          status: "failed",
          reason: "Docker container did not become running (state="
            + (current.Status || "unknown") + ").",
        };
      }
      await this.sleep(this.pollIntervalMs);
    }
  }
}
