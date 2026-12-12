import crypto from "node:crypto";
import { existsSync } from "node:fs";
import {
  appendFile,
  glob as globAsync,
  mkdir,
  readFile,
  readdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import childProcess, {
  type ExecFileOptionsWithStringEncoding,
  type ExecOptionsWithStringEncoding,
} from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { execa, execaSync } from "execa";
import { generateText, isLoopFinished, transcribe } from "ai";
import { createMCPClient } from "@ai-sdk/mcp";
import { drawSessionId } from "./sessionId.ts";

type PromiseExecFile = (
  file: string,
  args: string[],
  options: ExecFileOptionsWithStringEncoding,
) => Promise<{ stdout: string; stderr: string }>;

const execFile = promisify(childProcess.execFile) as unknown as PromiseExecFile;

interface PromiseExecResult {
  stdout: string;
  stderr: string;
}

type PromiseExec = (
  command: string,
  options?: ExecOptionsWithStringEncoding,
) => Promise<PromiseExecResult> & {
  child: { stdin: { end: () => void } | null };
};

const exec: PromiseExec = promisify(childProcess.exec);

export const childProcessDeps = {
  execFile,
  exec,
  spawn: childProcess.spawn,
  spawnSync: childProcess.spawnSync,
};

export const execaDeps = { execa, execaSync };

export const dbDeps = {
  open: (path: string) => new DatabaseSync(path),
};

export const randomDeps = {
  sessionId: () => drawSessionId((length) => crypto.randomInt(0, length)),
};

export const fsDeps = {
  readFile,
  writeFile,
  existsSync,
  readdir,
  mkdir,
  unlink,
  appendFile,
  stat,
  glob,
  gitLsFiles,
};

async function glob(pattern: string) {
  const results: string[] = [];
  for await (const entry of globAsync(pattern)) {
    results.push(entry);
  }
  return results;
}

async function gitLsFiles(regex: string) {
  const out = await childProcessDeps.execFile(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      regex,
    ],
    { encoding: "utf8" },
  );
  return out.stdout.split("\0").filter(Boolean);
}

export const processDeps = {
  env: {
    get: (key: string) => process.env[key],
    merge: (overrides: Record<string, string>) => ({
      ...process.env,
      ...overrides,
    }),
  },
  stdin: {
    setRawMode: (rawMode: boolean) => {
      if (!process.stdin.isTTY) return;
      process.stdin.setRawMode(rawMode);
    },
    readAll: () =>
      new Promise<string>((resolve, reject) => {
        const chunks: string[] = [];
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk: string) => chunks.push(chunk));
        process.stdin.on("end", () => resolve(chunks.join("")));
        process.stdin.on("error", reject);
      }),
  },
  stdout: {
    getColumns: (): number | undefined => process.stdout.columns,
    write: (out: string | Buffer) => {
      process.stdout.write(out);
    },
    isTTY: () => process.stdout.isTTY,
  },
  stderr: {
    write: (out: string) => {
      process.stderr.write(out);
    },
  },
  cwd: () => process.cwd(),
  argv: () => process.argv.slice(2),
  execPath: () => process.execPath,
  scriptPath: () => process.argv[1] ?? "",
  kill: (pid: number, signal: NodeJS.Signals | number) =>
    process.kill(pid, signal),
  once: (signal: NodeJS.Signals, callback: () => void) => {
    process.once(signal, callback);
  },
  nextTick: (callback: () => void) => {
    process.nextTick(callback);
  },
};

export const aiDeps = {
  generateText,
  isLoopFinished,
  transcribe,
};

export const mcpDeps = { createMCPClient };
