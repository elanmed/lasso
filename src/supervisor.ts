import { constants } from "node:os";
import type { SpawnOptions } from "node:child_process";
import { childProcessDeps, processDeps } from "./deps.ts";
import { print } from "./printing.ts";
import { tryCatch } from "./utils.ts";

export interface ProcessOutput {
  stdout: string;
  stderr: string;
  isRunning: boolean;
  exitCode: number | null;
}

const MAX_OUTPUT_BYTES = 1_048_576;
const STOP_GRACE_MS = 5_000;

export type ProcessKind = "command" | "subagent";

export interface ProcessSummary {
  pid: number;
  command: string;
  kind: ProcessKind;
  startedAt: number;
  isRunning: boolean;
  exitCode: number | null;
}

class OutputStream {
  private chunks: Buffer[] = [];
  private size = 0;

  push(chunk: Buffer) {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size > MAX_OUTPUT_BYTES) {
      const overflow = this.size - MAX_OUTPUT_BYTES;
      const first = this.chunks[0];
      if (first === undefined) return;
      if (first.length <= overflow) {
        this.chunks.shift();
        this.size -= first.length;
      } else {
        this.chunks[0] = first.subarray(overflow);
        this.size -= overflow;
      }
    }
  }

  toString() {
    return Buffer.concat(this.chunks).toString();
  }
}

interface SupervisedProcess {
  exitPromise: Promise<ProcessOutput>;
  pid: number;
  command: string;
  kind: ProcessKind;
  startedAt: number;
  stdout: OutputStream;
  stderr: OutputStream;
  isRunning: boolean;
  exitCode: number | null;
  killTimer: ReturnType<typeof setTimeout> | null;
}

const processes = new Map<number, SupervisedProcess>();

export interface RunInBackgroundOptions {
  kind: ProcessKind;
  stdin?: string;
  env?: Record<string, string>;
}

export function runInBackground(
  command: string,
  options: RunInBackgroundOptions,
): number | null {
  const spawnOptions: SpawnOptions = {
    shell: "/bin/bash",
    detached: true,
    stdio:
      options.stdin === undefined
        ? ["ignore", "pipe", "pipe"]
        : ["pipe", "pipe", "pipe"],
  };
  if (options.env !== undefined) {
    spawnOptions.env = processDeps.env.merge(options.env);
  }
  const child = childProcessDeps.spawn(command, spawnOptions);
  const pid = child.pid;
  if (pid === undefined) return null;
  child.unref();

  if (processes.has(pid)) {
    processes.delete(pid);
    print.warning(
      `Pid ${String(pid)} was reused by a new process, evicting the old record`,
    );
  }

  const { promise: exitPromise, resolve: resolveExited } =
    Promise.withResolvers<ProcessOutput>();
  const supervisedProcess: SupervisedProcess = {
    pid,
    command,
    kind: options.kind,
    startedAt: Date.now(),
    stdout: new OutputStream(),
    stderr: new OutputStream(),
    isRunning: true,
    exitCode: null,
    killTimer: null,
    exitPromise,
  };
  processes.set(pid, supervisedProcess);

  child.stdout?.on("data", (chunk: Buffer) => {
    supervisedProcess.stdout.push(chunk);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    supervisedProcess.stderr.push(chunk);
  });
  child.on("close", () => {
    resolveExited(toProcessOutput(supervisedProcess));
  });
  child.stdin?.on("error", () => undefined);
  if (options.stdin !== undefined) {
    child.stdin?.write(options.stdin);
    child.stdin?.end();
  }
  child.on("exit", (code: number | null) => {
    supervisedProcess.isRunning = false;
    supervisedProcess.exitCode = code;
    if (supervisedProcess.killTimer !== null) {
      clearTimeout(supervisedProcess.killTimer);
    }
  });

  return pid;
}

function toProcessOutput(supervisedProcess: SupervisedProcess): ProcessOutput {
  return {
    stdout: supervisedProcess.stdout.toString(),
    stderr: supervisedProcess.stderr.toString(),
    isRunning: supervisedProcess.isRunning,
    exitCode: supervisedProcess.exitCode,
  };
}

export function readProcessOutput(pid: number): ProcessOutput | null {
  const supervisedProcess = processes.get(pid);
  if (supervisedProcess === undefined) return null;
  return toProcessOutput(supervisedProcess);
}

export function waitForProcess(pid: number): Promise<ProcessOutput> | null {
  return processes.get(pid)?.exitPromise ?? null;
}

export function listProcesses(): ProcessSummary[] {
  return Array.from(processes.values(), (supervisedProcess) => ({
    pid: supervisedProcess.pid,
    command: supervisedProcess.command,
    kind: supervisedProcess.kind,
    startedAt: supervisedProcess.startedAt,
    isRunning: supervisedProcess.isRunning,
    exitCode: supervisedProcess.exitCode,
  }));
}

export function stopProcess(pid: number): boolean {
  const supervisedProcess = processes.get(pid);
  if (supervisedProcess === undefined) return false;
  if (!supervisedProcess.isRunning) return false;

  signalProcessGroup(supervisedProcess, constants.signals.SIGTERM);
  const killTimer = setTimeout(() => {
    if (supervisedProcess.isRunning) {
      signalProcessGroup(supervisedProcess, constants.signals.SIGKILL);
    }
  }, STOP_GRACE_MS);
  killTimer.unref();
  supervisedProcess.killTimer = killTimer;

  return true;
}

function signalProcessGroup(
  supervisedProcess: SupervisedProcess,
  signal: number,
) {
  tryCatch(() => processDeps.kill(-supervisedProcess.pid, signal));
}

export function stopAllProcesses() {
  for (const supervisedProcess of processes.values()) {
    if (!supervisedProcess.isRunning) continue;
    signalProcessGroup(supervisedProcess, constants.signals.SIGTERM);
    signalProcessGroup(supervisedProcess, constants.signals.SIGKILL);
  }
  processes.clear();
}
