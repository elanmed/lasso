import { constants } from "node:os";
import { execaDeps, processDeps } from "./deps.ts";
import { print } from "./printing.ts";
import { tryCatch } from "./utils.ts";

export interface ProcessOutput {
  stdout: string;
  stderr: string;
  isRunning: boolean;
  exitCode: number | null;
  signal: string | null;
}

export interface EndedProcess {
  pid: number;
  kind: ProcessKind;
  command: string;
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
}

const MAX_OUTPUT_BYTES = 1_048_576;
const STOP_GRACE_MS = 5_000;

export type ProcessKind = "command" | "subagent";

export const SUBAGENT_IDLE_EXIT_CODE = 124;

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
  ownerSessionId: string;
  startedAt: number;
  stdout: OutputStream;
  stderr: OutputStream;
  isRunning: boolean;
  exitCode: number | null;
  signal: string | null;
  stopRequested: boolean;
  killTimer: ReturnType<typeof setTimeout> | null;
}

const processes = new Map<number, SupervisedProcess>();

export interface RunInBackgroundOptions {
  kind: ProcessKind;
  ownerSessionId: string;
  onExit: (ended: EndedProcess) => void;
  stdin?: string;
  env?: Record<string, string>;
}

export function runInBackground(
  command: string,
  options: RunInBackgroundOptions,
): number | null {
  const subprocess = execaDeps.execa(command, {
    shell: "/bin/bash",
    detached: true,
    cleanup: false,
    buffer: false,
    stdio:
      options.stdin === undefined
        ? ["ignore", "pipe", "pipe"]
        : ["pipe", "pipe", "pipe"],
    ...(options.env === undefined
      ? {}
      : { env: processDeps.env.merge(options.env) }),
    reject: false,
  });
  const pid = subprocess.pid;
  if (pid === undefined) return null;
  const child = subprocess.nodeChildProcess;
  child.unref();
  // nothing awaits the subprocess, so a rejection would be unhandled
  subprocess.catch(() => undefined);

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
    ownerSessionId: options.ownerSessionId,
    startedAt: Date.now(),
    stdout: new OutputStream(),
    stderr: new OutputStream(),
    isRunning: true,
    exitCode: null,
    signal: null,
    stopRequested: false,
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
    if (!supervisedProcess.stopRequested) {
      options.onExit(toEndedProcess(supervisedProcess));
    }
  });
  child.stdin?.on("error", () => undefined);
  if (options.stdin !== undefined) {
    child.stdin?.write(options.stdin);
    child.stdin?.end();
  }
  child.on("exit", (code: number | null, signal: string | null) => {
    supervisedProcess.isRunning = false;
    supervisedProcess.exitCode = code;
    supervisedProcess.signal = signal;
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
    signal: supervisedProcess.signal,
  };
}

function toEndedProcess(supervisedProcess: SupervisedProcess): EndedProcess {
  return {
    pid: supervisedProcess.pid,
    kind: supervisedProcess.kind,
    command: supervisedProcess.command,
    exitCode: supervisedProcess.exitCode,
    signal: supervisedProcess.signal,
    stdout: supervisedProcess.stdout.toString(),
    stderr: supervisedProcess.stderr.toString(),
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

  supervisedProcess.stopRequested = true;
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
    supervisedProcess.stopRequested = true;
    signalProcessGroup(supervisedProcess, constants.signals.SIGTERM);
    signalProcessGroup(supervisedProcess, constants.signals.SIGKILL);
  }
  processes.clear();
}
