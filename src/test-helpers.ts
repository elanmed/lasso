import os from "node:os";
import crypto from "node:crypto";
import { mock } from "node:test";
import assert from "node:assert/strict";
import readline from "node:readline/promises";
import { EventEmitter } from "node:events";
import { stdin } from "node:process";
import { type SignalConstants } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type LanguageModelUsage, type ModelMessage } from "ai";
import { type MCPClient } from "@ai-sdk/mcp";
import { type ExecaError, type ResultPromise } from "execa";
import {
  aiDeps,
  dbDeps,
  execaDeps,
  fsDeps,
  mcpDeps,
  processDeps,
  randomDeps,
} from "./deps.ts";
import { closeDatabase, insertSession, listNewMail } from "./storage.ts";
import { initKeypress } from "./app.ts";
import { handOffTerminal, type StdinGate } from "./handoff.ts";
import type { ToolCall } from "./tools.ts";
import {
  runInBackground,
  stopAllProcesses,
  type RunInBackgroundOptions,
} from "./supervisor.ts";
import {
  actions,
  getState,
  type MCPToolSet,
  type MCPToolSets,
} from "./state.ts";
import { type Key, type SdkProvider } from "./schemas.ts";

export function makeSubagentLaunchInput(prompt: string, model: string) {
  return { prompt, config: { model } };
}

export const testConfig = {
  model: "claude-sonnet-4-6",
  baseURL: "https://api.example.com",
};

export function makeLanguageModelUsage({
  inputTokens,
  outputTokens,
  cacheReadTokens,
  cacheWriteTokens,
}: {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}): LanguageModelUsage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    inputTokenDetails: { cacheReadTokens, cacheWriteTokens },
    outputTokenDetails: { textTokens: outputTokens, reasoningTokens: 0 },
  } as LanguageModelUsage;
}

export function makeMcpTool() {
  return {
    inputSchema: z.object({}),
    execute: () => ({ content: [] }),
  };
}

interface FakeFsDeps {
  _files: Map<string, string>;
  _dirs: Set<string>;
  _globResults: Map<string, string[]>;
  _gitLsFilesResults: Map<string, string[]>;
  _restore: () => void;
  readFile: (
    path: string,
    options?: { encoding?: BufferEncoding | null } | BufferEncoding,
  ) => Promise<Buffer | string>;
  writeFile: (
    path: string,
    content: string,
    options?: { signal?: AbortSignal },
  ) => Promise<void>;
  existsSync: (path: string) => boolean;
  readdir: (path: string) => Promise<string[]>;
  mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
  unlink: (path: string) => Promise<void>;
  appendFile: (
    path: string,
    content: string,
    options?: { signal?: AbortSignal },
  ) => Promise<void>;
  stat: (path: string) => Promise<{
    isFile: () => boolean;
    isDirectory: () => boolean;
  }>;
  glob: (pattern: string) => Promise<string[]>;
  gitLsFiles: (pattern: string) => string[];
}

const EXCLUDED_KEYS = [
  "_files",
  "_dirs",
  "_globResults",
  "_gitLsFilesResults",
  "_restore",
];

function makeFakeFsDeps(overrides: Partial<FakeFsDeps> = {}): FakeFsDeps {
  const _files = new Map<string, string>();
  const _dirs = new Set<string>();
  const _globResults = new Map<string, string[]>();
  const _gitLsFilesResults = new Map<string, string[]>();
  const _mtimes = new Map<string, number>();

  let _mtimeCounter = 0;

  return {
    _files,
    _dirs,
    _globResults,
    _gitLsFilesResults,
    readFile: (
      path: string,
      options?: { encoding?: BufferEncoding | null } | BufferEncoding,
    ) => {
      const content = _files.get(path);
      if (content === undefined) {
        return Promise.reject(new Error(`ENOENT: ${path}`));
      }
      return Promise.resolve(
        typeof options === "string" ? content : Buffer.from(content),
      );
    },
    writeFile: (path: string, content: string) => {
      _files.set(path, content);
      _mtimes.set(path, ++_mtimeCounter);
      return Promise.resolve();
    },
    existsSync: (path: string) => _files.has(path) || _dirs.has(path),
    readdir: (path: string) => {
      const prefix = path + "/";
      const result = new Set<string>();
      for (const filePath of _files.keys()) {
        if (filePath.startsWith(prefix)) {
          const name = filePath.slice(prefix.length).split("/")[0];
          if (name !== undefined) result.add(name);
        }
      }
      for (const dirPath of _dirs) {
        if (dirPath.startsWith(prefix)) {
          const name = dirPath.slice(prefix.length).split("/")[0];
          if (name !== undefined) result.add(name);
        }
      }
      return Promise.resolve([...result]);
    },
    mkdir: (path: string) => {
      _dirs.add(path);
      return Promise.resolve();
    },
    unlink: (path: string) => {
      if (!_files.has(path)) {
        return Promise.reject(
          makeErrnoError("ENOENT", `ENOENT: no such file: ${path}`),
        );
      }
      _files.delete(path);
      _mtimes.delete(path);
      return Promise.resolve();
    },
    appendFile: (path: string, content: string) => {
      _files.set(path, (_files.get(path) ?? "") + content);
      _mtimes.set(path, ++_mtimeCounter);
      return Promise.resolve();
    },
    stat: (path: string) =>
      Promise.resolve({
        isFile: () => _files.has(path),
        isDirectory: () => _dirs.has(path),
        mtimeMs: _mtimes.get(path) ?? 0,
      }),
    glob: (pattern: string) => Promise.resolve(_globResults.get(pattern) ?? []),
    gitLsFiles: (pattern: string) => _gitLsFilesResults.get(pattern) ?? [],
    _restore: () => {
      _files.clear();
      _dirs.clear();
      _globResults.clear();
      _gitLsFilesResults.clear();
      _mtimes.clear();
      _mtimeCounter = 0;
    },
    ...overrides,
  };
}

export function mockStdoutWrites(
  opts: { includeSpinnerFrames?: boolean } = {},
) {
  const { includeSpinnerFrames = false } = opts;
  const writes: string[] = [];
  mock.method(processDeps.stdout, "write", (out: string) => {
    if (!includeSpinnerFrames && out.includes("\r")) return;
    writes.push(out);
  });
  return () => writes;
}

export async function handOffWithWritesSnapshot<T>(
  getWrites: () => string[],
  callback: () => Promise<T>,
  stdinGate: StdinGate,
) {
  let writesDuringCallback: string[] = [];
  const result = await handOffTerminal(async () => {
    const value = await callback();
    writesDuringCallback = [...getWrites()];
    return value;
  }, stdinGate);
  return { result, writesDuringCallback };
}

export function mockStderrWrites() {
  const writes: string[] = [];
  mock.method(processDeps.stderr, "write", (out: string) => {
    writes.push(out);
  });
  return () => writes;
}

export type StdinCall = "pause" | "resume";

export function mockStdinPauseResume() {
  const calls: StdinCall[] = [];
  mock.method(processDeps.stdin, "pause", () => {
    calls.push("pause");
  });
  mock.method(processDeps.stdin, "resume", () => {
    calls.push("resume");
  });
  return calls;
}

function makeFakeProcessEnv() {
  const map = new Map<string, string>();

  return {
    get(key: string) {
      return map.get(key);
    },
    all() {
      return Object.fromEntries(map);
    },
    _set(key: string, value: string) {
      return map.set(key, value);
    },
    _clear() {
      map.clear();
    },
  };
}

function makeFakeCwd() {
  let cwd = "/test-cwd";
  return {
    _cwd: cwd,
    _set(val: string) {
      cwd = val;
    },
    get() {
      return cwd;
    },
  };
}

export const testFs = makeFakeFsDeps();
export const testProcessEnv = makeFakeProcessEnv();
const testCwd = makeFakeCwd();

function makeFakeArgv() {
  let argv: string[] = [];
  return {
    _set(val: string[]) {
      argv = val;
    },
    get() {
      return argv;
    },
  };
}

export const testProcessArgv = makeFakeArgv();

export const BLUE = "\x1b[34m";
export const GREEN = "\x1b[32m";
export const RED = "\x1b[31m";
export const RESET = "\x1b[0m";
export const UP_1 = "\x1b[1A";
export const UP_2 = "\x1b[2A";
export const DOWN_1 = "\x1b[1B";
export const DOWN_2 = "\x1b[2B";
export const CLEAR_LINE = "\x1b[2K";
export const CR = "\r";
export const YELLOW = "\x1b[33m";
export const GREY = "\x1b[90m";
export const BOLD = "\x1b[1m";
export const BOLD_RESET = "\x1b[22m";
export const PURPLE = "\x1b[35m";

export function makeFakeRl(overrides: object = {}) {
  return {
    write: () => null,
    prompt: () => null,
    pause: () => null,
    resume: () => null,
    line: "",
    close: () => null,
    question: () => Promise.resolve(""),
    ...overrides,
  } as unknown as readline.Interface;
}

export function makeFakeRlWithWrites(overrides: object = {}) {
  const writes: { chunk: unknown; key: unknown }[] = [];
  const rl = makeFakeRl({
    write: (chunk: unknown, key?: unknown) => {
      writes.push({ chunk, key });
    },
    ...overrides,
  });
  return { rl, writes };
}

export function resetTestState() {
  stopAllProcesses();
  actions.resetState();
  actions.terminal.setTempFilePaths({
    editor: "/tmp/lasso-test-uuid.txt",
    recorder: "/tmp/lasso-test-uuid.wav",
    pager: "/tmp/lasso-test-uuid.txt",
  });
}

export function addParentSessionRow() {
  addSessionRow({
    sessionId: "parent-session",
    cwd: "/test-cwd",
    startedAt: 0,
    lastAliveAt: 0,
    parentSessionId: null,
  });
}

export function addSessionRow({
  sessionId,
  cwd,
  startedAt,
  lastAliveAt,
  parentSessionId,
  forkedFromSessionId = null,
  prompt = null,
  isReadOnly = false,
  pid = process.pid,
}: {
  sessionId: string;
  cwd: string;
  startedAt: number;
  lastAliveAt: number;
  parentSessionId: string | null;
  forkedFromSessionId?: string | null;
  prompt?: string | null;
  isReadOnly?: boolean;
  pid?: number;
}) {
  return insertSession({
    sessionId,
    cwd,
    startedAt,
    lastAliveAt,
    pid,
    parentSessionId,
    forkedFromSessionId,
    prompt,
    isReadOnly,
  });
}

export function setupFakeDatabase() {
  closeDatabase();
  const database = new DatabaseSync(":memory:");
  mock.method(dbDeps, "open", () => database);
  return database;
}

export function mockSessionId(sessionId: string) {
  mock.method(randomDeps, "sessionId", () => sessionId);
}

export function mockSessionIds(sessionIds: string[]) {
  const remaining = [...sessionIds];
  mock.method(randomDeps, "sessionId", () => {
    const sessionId = remaining.shift();
    if (sessionId === undefined) throw new Error("ran out of session ids");
    return sessionId;
  });
}

export function mockShortId(shortId: string) {
  mock.method(
    crypto,
    "randomBytes",
    () =>
      ({
        toString: () => shortId,
      }) as Buffer,
  );
}

export function setupTestContext({
  now = 0,
  apiKey = "api-key",
  sdkProvider = "anthropic" as const,
  model = "main-model",
}: {
  now?: number;
  apiKey?: string | null;
  sdkProvider?: SdkProvider | null;
  model?: string | null;
} = {}) {
  process.env["TZ"] = "UTC";
  const database = setupFakeDatabase();
  testFs._restore();
  for (const key of Object.keys(testFs)) {
    if (!EXCLUDED_KEYS.includes(key)) {
      mock.method(
        fsDeps,
        key as keyof typeof fsDeps,
        testFs[key as keyof typeof testFs] as never,
      );
    }
  }

  testProcessEnv._clear();
  mock.method(processDeps.env, "get", (key: string) => testProcessEnv.get(key));
  mock.method(
    processDeps.env,
    "merge",
    (overrides: Record<string, string>) => ({
      ...testProcessEnv.all(),
      ...overrides,
    }),
  );
  mock.method(processDeps, "cwd", () => testCwd.get());
  testProcessArgv._set([]);
  mock.method(processDeps, "argv", () => testProcessArgv.get());
  mock.method(processDeps.stdout, "write", () => true);
  mock.method(processDeps.stdout, "isTTY", () => true);
  mock.method(processDeps.stdout, "getRows", () => 24);
  mock.method(processDeps.stderr, "write", () => true);
  mockExecaSyncSuccess();
  mock.method(execaDeps, "execa", ((file: string, args?: readonly string[]) => {
    const isGitProbe =
      file === "git" &&
      Array.isArray(args) &&
      args.join(" ") === "rev-parse --is-inside-work-tree";
    return fakeExecaSubprocess({
      result: { stdout: isGitProbe ? "true" : "" },
    });
  }) as never);
  mock.method(os, "homedir", () => "/fake-home");
  mock.method(os, "tmpdir", () => "/tmp");
  mockShortId("test-uuid");
  mockSessionId("test-uuid");
  mock.method(Date, "now", () => now);
  mock.method(process.hrtime, "bigint", () => BigInt(0));
  mock.method(
    globalThis,
    "setInterval",
    () => 0 as unknown as ReturnType<typeof setInterval>,
  );
  mock.method(globalThis, "clearInterval", () => undefined);
  resetTestState();
  if (apiKey !== null) {
    testProcessEnv._set("LASSO_API_KEY", apiKey);
  }
  if (sdkProvider !== null) {
    actions.config.setSdkProvider(sdkProvider);
  }
  if (model !== null) {
    actions.config.setModel(model);
  }

  return database;
}

export function makeGenerateTextResult(
  overrides: Record<string, unknown> = {},
) {
  const {
    finalStepUsage,
    usage: usageOverrides,
    ...overridesRest
  } = { ...overrides } as {
    finalStepUsage?: Record<string, unknown>;
    usage?: Record<string, unknown>;
    [key: string]: unknown;
  };

  const usage = {
    inputTokens: 10,
    outputTokens: 5,
    inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
    ...usageOverrides,
  };
  const finalStep = {
    usage: {
      ...usage,
      ...(finalStepUsage ?? {}),
    },
  };
  return {
    text: "response text",
    usage,
    finalStep,
    responseMessages: [],
    ...overridesRest,
  };
}

export function makeMockUsage(
  overrides: {
    inputTokens?: number;
    outputTokens?: number | undefined;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  } = {},
) {
  const usage: {
    inputTokens: number;
    outputTokens: number | undefined;
    inputTokenDetails: { cacheReadTokens: number; cacheWriteTokens: number };
  } = {
    inputTokens: 0,
    outputTokens: 25_000,
    inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
  };
  if (overrides.inputTokens !== undefined) {
    usage.inputTokens = overrides.inputTokens;
  }
  if ("outputTokens" in overrides) {
    usage.outputTokens = overrides.outputTokens;
  }
  if (overrides.cacheReadTokens !== undefined) {
    usage.inputTokenDetails.cacheReadTokens = overrides.cacheReadTokens;
  }
  if (overrides.cacheWriteTokens !== undefined) {
    usage.inputTokenDetails.cacheWriteTokens = overrides.cacheWriteTokens;
  }
  return usage;
}

export function mockProcessExit() {
  return mock.method(process, "exit", () => {
    throw new Error("process.exit called");
  });
}

export function makeAbortError(message = "aborted") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

export function getPrepareStep(options: Record<string, unknown>) {
  return options["prepareStep"] as
    | ((step: { stepNumber: number }) => Promise<{ messages: ModelMessage[] }>)
    | undefined;
}

export function getToolExecutionEndCallback(options: Record<string, unknown>) {
  return options["onToolExecutionEnd"] as (arg: {
    toolCall: ToolCall;
    toolOutput: { type: string };
  }) => Promise<void>;
}

export async function completeGenerateTextStep(
  options: Record<string, unknown>,
  result: ReturnType<typeof makeGenerateTextResult>,
) {
  const onStepEnd = options["onStepEnd"] as
    | ((stepResult: {
        usage: Record<string, unknown>;
        text: string;
        response: { messages: ModelMessage[] };
      }) => Promise<void>)
    | undefined;
  if (onStepEnd === undefined) return result;

  await onStepEnd({
    usage: result.finalStep.usage,
    text: result.text,
    response: { messages: result.responseMessages },
  });
  return result;
}

export async function failGenerateTextStep(
  options: Record<string, unknown>,
  error: unknown,
): Promise<never> {
  const onStepError = options["onStepError"] as
    ((stepError: { error: unknown }) => Promise<void>) | undefined;
  await onStepError?.({ error });
  throw error;
}

export function mockGenerateTextResults(
  results: unknown[],
  onCall?: (opts: Record<string, unknown>, resultIdx: number) => void,
) {
  let resultIdx = 0;
  return mock.method(
    aiDeps,
    "generateText",
    async (opts: Record<string, unknown>) => {
      onCall?.(opts, resultIdx);
      const result = results[resultIdx];
      resultIdx = resultIdx + 1;
      if (result instanceof Error) return Promise.reject(result);
      return completeGenerateTextStep(
        opts,
        makeGenerateTextResult(result as never),
      );
    },
  );
}

export function getCapturedMessages(
  options: Record<string, unknown> | undefined,
) {
  const messages = options?.["messages"];
  assert.ok(Array.isArray(messages), "Expected messages in generateText call");
  return messages as ModelMessage[];
}

export function fakeExecaError({
  message,
  exitCode,
  signal,
  isMaxBuffer = false,
  isCanceled = false,
  stdout = "",
  stderr = "",
}: {
  message: string;
  exitCode?: number;
  signal?: keyof SignalConstants;
  isMaxBuffer?: boolean;
  isCanceled?: boolean;
  stdout?: string;
  stderr?: string;
}): ExecaError {
  return Object.assign(new Error(message), {
    name: "ExecaError",
    shortMessage: message,
    failed: true,
    isTerminated: signal !== undefined,
    isMaxBuffer,
    isCanceled,
    exitCode,
    signal,
    stdout,
    stderr,
  }) as unknown as ExecaError;
}

export function fakeExecaSubprocess({
  result = {},
  error,
  pid = 1234,
}: {
  result?: object | Promise<object>;
  error?: Error;
  pid?: number;
}): ResultPromise {
  const promise =
    error === undefined ? Promise.resolve(result) : Promise.reject(error);
  return Object.assign(promise, {
    pid,
    kill: () => true,
    stdin: null,
    stdout: null,
    stderr: null,
    stdio: [null, null, null],
    all: null,
    nodeChildProcess:
      new EventEmitter() as unknown as ResultPromise["nodeChildProcess"],
  }) as unknown as ResultPromise;
}

function isRejectFalse(options: unknown) {
  if (typeof options !== "object" || options === null) return false;
  return "reject" in options && options.reject === false;
}

function parseExecaCall(file: string, args: unknown, options: unknown) {
  const rest = Array.isArray(args) ? args : undefined;
  return {
    command:
      rest !== undefined && rest.length > 0
        ? `${file} ${rest.join(" ")}`
        : file,
    callOptions: rest === undefined ? args : options,
  };
}

export function mockExecaSyncSuccess() {
  mock.method(execaDeps, "execaSync", (() => ({
    stdout: "",
    stderr: "",
    exitCode: 0,
  })) as never);
}

export function mockExecaSync(
  calls: (
    { stdout?: string; stderr?: string; exitCode?: number } | { error: Error }
  )[],
  commands?: string[],
  onCall?: (cmd: string, options: unknown) => void,
) {
  const queue = [...calls];
  const implementation = (file: string, args?: unknown, options?: unknown) => {
    const { command, callOptions } = parseExecaCall(file, args, options);
    commands?.push(command);
    onCall?.(command, callOptions);
    const call = queue.shift();
    if (call === undefined) {
      throw new Error(`Unexpected execa call: ${command}`);
    }
    if ("error" in call) throw call.error;
    return { stdout: "", stderr: "", exitCode: 0, ...call };
  };
  mock.method(execaDeps, "execaSync", implementation as never);
}

export function mockExecaCalls(
  calls: ({ stdout: string; stderr?: string } | { error: Error })[],
  commands?: string[],
  onCall?: (cmd: string, options: unknown) => void,
) {
  const queue = [...calls];
  const implementation = (file: string, args?: unknown, options?: unknown) => {
    const { command, callOptions } = parseExecaCall(file, args, options);
    commands?.push(command);
    onCall?.(command, callOptions);
    const call = queue.shift();
    if (call === undefined) {
      return fakeExecaSubprocess({
        error: new Error(`Unexpected execa call: ${command}`),
      });
    }
    if ("error" in call) {
      if (isRejectFalse(callOptions)) {
        return fakeExecaSubprocess({ result: call.error });
      }
      return fakeExecaSubprocess({ error: call.error });
    }
    return fakeExecaSubprocess({
      result: { stderr: "", exitCode: 0, ...call },
    });
  };
  mock.method(execaDeps, "execa", implementation as never);
}

export function mockGenerateText(implementation: unknown) {
  mock.method(aiDeps, "generateText", implementation as never);
}

export function getParentMailBodies(parentSessionId: string) {
  return listNewMail(parentSessionId)?.map((item) => item.body);
}

export function getBatState() {
  return {
    batAvailable: getState().content.batAvailable,
    configWarningMessages: getState().content.configWarningMessages,
  };
}

export function makeBashWriteCall(filePaths: string[], toolCallId = "call-1") {
  return {
    toolName: "bash",
    toolCallId,
    input: {
      fileSystemAccessType: "create-update-delete" as const,
      filePaths,
      command: "write",
    },
  };
}
export function startBackgroundProcess(
  command: string,
  options: Partial<RunInBackgroundOptions> = {},
) {
  const pid = runInBackground(command, {
    kind: "command",
    ownerSessionId: "test-uuid",
    onExit: () => undefined,
    ...options,
  });
  if (pid === null) throw new Error("Failed to start the background process");
  return pid;
}

export interface FakeBackgroundStdin extends EventEmitter {
  writes: string[];
  ended: boolean;
  write: (chunk: string) => void;
  end: () => void;
}

export interface FakeBackgroundChild extends EventEmitter {
  pid?: number;
  stdout: EventEmitter;
  stderr: EventEmitter;
  stdin: FakeBackgroundStdin;
  unrefed: boolean;
  unref: () => void;
}

export interface FakeSpawnOptions {
  shell: string;
  detached: boolean;
  cleanup: boolean;
  buffer: boolean;
  stdio: string[];
  env?: Record<string, string>;
  reject: boolean;
}

export function mockBackgroundSpawn({
  pid = 4_242,
  withPid = true,
  pidStep = 1,
  spawnError,
}: {
  pid?: number;
  withPid?: boolean;
  pidStep?: number;
  spawnError?: Error;
} = {}) {
  const spawnCalls: { command: string; options: FakeSpawnOptions }[] = [];
  const children: FakeBackgroundChild[] = [];
  mock.method(execaDeps, "execa", ((command: string, options: unknown) => {
    spawnCalls.push({ command, options: options as FakeSpawnOptions });
    const stdin: FakeBackgroundStdin = Object.assign(new EventEmitter(), {
      writes: [] as string[],
      ended: false,
      write: (chunk: string) => {
        stdin.writes.push(chunk);
      },
      end: () => {
        stdin.ended = true;
      },
    });
    const child: FakeBackgroundChild = Object.assign(new EventEmitter(), {
      ...(withPid ? { pid: pid + children.length * pidStep } : {}),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin,
      unrefed: false,
      unref: () => {
        child.unrefed = true;
      },
    });
    const emit = child.emit.bind(child);
    child.emit = (event: string, ...args: unknown[]) => {
      const result = emit(event, ...args);
      if (event === "exit") emit("close", ...args);
      return result;
    };
    children.push(child);
    const result =
      spawnError === undefined
        ? Promise.resolve({ failed: false })
        : Promise.reject(spawnError);
    return Object.assign(result, {
      pid: child.pid,
      nodeChildProcess: child,
      kill: () => true,
      stdin: child.stdin,
      stdout: child.stdout,
      stderr: child.stderr,
      stdio: [null, child.stdout, child.stderr],
      all: null,
    });
  }) as never);
  return { spawnCalls, children };
}

export function isInteractiveExecaCall(options: unknown) {
  if (typeof options !== "object" || options === null) return false;
  return (
    "shell" in options &&
    options.shell === true &&
    "stdio" in options &&
    options.stdio === "inherit"
  );
}

export function delegateExeca() {
  return execaDeps.execa as unknown as (
    file: string,
    args?: unknown,
    options?: unknown,
  ) => unknown;
}

export function setInsideTmux() {
  testProcessEnv._set("TMUX", "/tmp/tmux-1000/default,4242,0");
  testProcessEnv._set("TMUX_PANE", "%3");
}

export function setHeldEditorPane(height: number, editorPaneId: string) {
  setInsideTmux();
  actions.config.setEditorPaneHeight(height);
  actions.terminal.setEditorPaneId(editorPaneId);
}

export function mockTmuxCalls(
  results: ({ stdout?: string } | { error: Error })[],
  onCall?: (args: string[]) => void,
) {
  const calls: string[][] = [];
  const queue = [...results];
  const delegate = delegateExeca();
  mock.method(execaDeps, "execa", ((
    file: string,
    args?: unknown,
    options?: unknown,
  ) => {
    if (file !== "tmux") return delegate(file, args, options);
    const tmuxArgs = Array.isArray(args) ? (args as string[]) : [];
    calls.push(tmuxArgs);
    onCall?.(tmuxArgs);
    const result = queue.shift();
    if (result === undefined) {
      return fakeExecaSubprocess({
        error: new Error(`Unexpected tmux call: ${tmuxArgs.join(" ")}`),
      });
    }
    if ("error" in result) return fakeExecaSubprocess({ error: result.error });
    return fakeExecaSubprocess({ result: { stdout: result.stdout ?? "" } });
  }) as never);
  return calls;
}

export function mockEditorInPane(contents: (string | null)[]) {
  const remaining = [...contents];
  return mockTmuxCalls(
    contents.flatMap(() => [{}, {}, {}, {}, {}]),
    (args) => {
      const command = args[4];
      if (command === undefined) return;
      if (!command.includes("tmux wait-for -S")) return;
      const content = remaining.shift();
      if (content === undefined || content === null) return;
      void testFs.writeFile(getState().terminal.tempFilePaths.editor, content);
    },
  );
}

export function mockEditorSpawn(onSpawn?: (cmd: string) => object | undefined) {
  const spawned: string[] = [];
  const spawnOptions: unknown[] = [];
  const delegate = delegateExeca();
  mock.method(execaDeps, "execa", ((
    file: string,
    args?: unknown,
    options?: unknown,
  ) => {
    const callOptions = Array.isArray(args) ? options : args;
    if (!isInteractiveExecaCall(callOptions)) {
      return delegate(file, args, options);
    }
    spawned.push(file);
    spawnOptions.push(callOptions);
    return fakeExecaSubprocess({
      result: onSpawn?.(file) ?? { failed: false },
    });
  }) as never);
  return { spawned, spawnOptions };
}

export function setupKeypressTests() {
  const { rl, writes } = makeFakeRlWithWrites();
  actions.terminal.setRl(rl);
  actions.abortControllers.setQuestion(new AbortController());
  initKeypress(rl);

  const emitKey = (key: Key, char = key.name) => {
    actions.terminal.resetStdout();
    writes.length = 0;
    stdin.emit("keypress", char, key);
  };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const cleanup = () => {
    stdin.removeAllListeners("keypress");
    stdin.pause();
  };

  return { rl, writes, emitKey, flush, cleanup };
}

export function mockFailingDatabase(message = "database is locked") {
  closeDatabase();
  mock.method(dbDeps, "open", () => {
    const failingDatabase = {
      close: () => undefined,
      exec: () => {
        throw new Error(message);
      },
      prepare: () => {
        throw new Error(message);
      },
    };
    return failingDatabase as unknown as DatabaseSync;
  });
}

export function flushPromises() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

export async function waitUntil(condition: () => boolean) {
  for (let attempt = 0; attempt < 1_000; attempt++) {
    if (condition()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Condition was never met");
}

export function mockSetInterval() {
  const callbacks: (() => void)[] = [];
  mock.method(globalThis, "setInterval", (cb: () => void) => {
    callbacks.push(cb);
    return callbacks.length as unknown as ReturnType<typeof setInterval>;
  });
  return callbacks;
}

export type MockTimeout = (() => void) & {
  delay: number;
  isUnrefed: boolean;
  isCleared: boolean;
};

export function mockSetTimeout() {
  const timeouts: MockTimeout[] = [];
  const handles = new Map<object, MockTimeout>();
  mock.method(globalThis, "setTimeout", (cb: () => void, delay: number) => {
    const timeout: MockTimeout = Object.assign(
      () => {
        if (timeout.isCleared) return;
        cb();
      },
      { delay, isUnrefed: false, isCleared: false },
    );
    const handle = {
      unref: () => {
        timeout.isUnrefed = true;
      },
    };
    handles.set(handle, timeout);
    timeouts.push(timeout);
    return handle as unknown as ReturnType<typeof setTimeout>;
  });
  mock.method(globalThis, "clearTimeout", (handle: object) => {
    const timeout = handles.get(handle);
    if (timeout === undefined) return;
    timeout.isCleared = true;
  });
  return timeouts;
}

export function fireTimeout(timeout: MockTimeout | undefined) {
  assert(timeout !== undefined);
  timeout();
  return flushPromises();
}

export function mockClearInterval(callbacks: (() => void)[]) {
  mock.method(globalThis, "clearInterval", () => {
    callbacks.length = 0;
  });
}

export function makeErrnoError(
  code: string,
  message = code,
): NodeJS.ErrnoException {
  const err = new Error(message) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

export function mockSubagentPaths({
  execPath = "/usr/local/bin/lasso",
  scriptPath = "/usr/local/bin/lasso",
}: { execPath?: string; scriptPath?: string } = {}) {
  mock.method(processDeps, "execPath", () => execPath);
  mock.method(processDeps, "scriptPath", () => scriptPath);
}

export function mockProcessKill() {
  const signals: { pid: number; signal: NodeJS.Signals | number }[] = [];
  mock.method(
    processDeps,
    "kill",
    (pid: number, signal: NodeJS.Signals | number) => {
      signals.push({ pid, signal });
      return true;
    },
  );
  return signals;
}

export function mockKillWithDeadPid(deadPid: number) {
  mock.method(processDeps, "kill", (pid: number) => {
    if (pid === deadPid) {
      throw makeErrnoError("ESRCH", "No such process");
    }
  });
}

export async function drainTimerCallbacks(
  callbacks: (() => void)[],
  { keep = 0 }: { keep?: number } = {},
) {
  await new Promise<void>((resolve) => setImmediate(resolve));
  while (callbacks.length > keep) {
    const callback = callbacks.shift();
    assert(callback !== undefined);
    callback();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

export function makeFakeMcpClient({
  tools,
  close,
  listResources,
  readResource,
  serverInfo,
  instructions,
}: {
  tools?: () => Promise<unknown>;
  close?: () => Promise<void> | void;
  listResources?: (options?: {
    params?: { cursor: string };
  }) => Promise<unknown>;
  readResource?: (args: { uri: string }) => Promise<unknown>;
  serverInfo?: { name: string; version: string };
  instructions?: string;
} = {}) {
  return {
    tools: tools ?? (() => Promise.resolve({})),
    close: close ?? (() => Promise.resolve()),
    listResources: listResources ?? (() => Promise.resolve({})),
    readResource: readResource ?? (() => Promise.resolve({})),
    serverInfo: serverInfo ?? { name: "fake-server", version: "0.0.0" },
    instructions,
  } as unknown as MCPClient;
}

export function setMcpClients({
  clients,
  toolSets = {},
}: {
  clients: Record<string, unknown>;
  toolSets?: Record<string, unknown>;
}) {
  actions.mcp.setClientsAndToolSets(
    clients as Record<string, MCPClient>,
    toolSets as MCPToolSets,
  );
}

export function makeFakeMcpToolSet(tools: Record<string, unknown>) {
  return tools as unknown as MCPToolSet;
}

export function setTokenBreakdownMcps() {
  actions.config.setMcps({
    second: { type: "stdio", command: "second" },
    first: { type: "stdio", command: "first" },
  });
  setMcpClients({
    clients: { first: makeFakeMcpClient(), second: makeFakeMcpClient() },
    toolSets: {
      first: { first_tool: { description: "A" } },
      second: { second_tool: { description: "B" } },
    },
  });
}

export function setTokenBreakdownSkills() {
  actions.content.setSkills([
    {
      name: "local-skill",
      description: "123",
      dir: "/local-skill",
      content: "local body",
      source: "local",
    },
    {
      name: "global-skill",
      description: "456789",
      dir: "/global-skill",
      content: "global body",
      source: "global",
    },
    {
      name: "glob-skill",
      description: "12",
      dir: "/glob-skill",
      content: "glob body",
      source: "glob",
    },
    {
      name: "context-skill",
      description: "abc",
      dir: "/context-skill",
      content: "context body",
      source: "agent-context",
    },
    {
      name: "disabled-skill",
      description: "ignored description",
      dir: "/disabled-skill",
      content: "disabled body",
      source: "local",
      disableModelInvocation: true,
    },
  ]);
}

export function mockMcpClients(...clients: (MCPClient | Error)[]) {
  let index = 0;
  return mock.method(mcpDeps, "createMCPClient", () => {
    const client = clients[index];
    index += 1;
    if (client === undefined || client instanceof Error) {
      return Promise.reject(
        client ?? new Error("unexpected createMCPClient call"),
      );
    }
    return Promise.resolve(client);
  });
}

export const webSearchLis = [
  "- When using the `web_fetch_html` tool or the `web_fetch_json` tool for web search, note that Google, Bing, and most other search engines block automated requests.",
  "- Instead, use the following agent-friendly search engines via constructed urls.",
  "  - `https://html.duckduckgo.com/html/?q=<url-encoded query>` (use with the `web_fetch_html` tool).",
  "  - `https://search.marginalia.nu/search?query=<url-encoded query>` (use with the `web_fetch_html` tool).",
  "  - `https://en.wikipedia.org/w/index.php?search=<url-encoded query>` (use with the `web_fetch_html` tool).",
];

export const bashInstructionsLis = (includeWrite: boolean) => [
  "",
  "## Filesystem actions via bash",
  "",
  "The following instructions show how to use plain bash to perform basic file operations. These instructions are suggestions - use them at your discretion. For example, you may prefer to write an inline Python or Node.js script, especially when editing multiple files at once.",
  "",
  "Note: ${START}, ${END}, ${LINE} are placeholders. Replace with actual line numbers.",
  "",
  "### Read a range of lines",
  "```bash",
  'sed -n "${START},${END}p" target.txt',
  "```",
  ...(includeWrite
    ? [
        "",
        "### Write content to an empty file",
        "```bash",
        "cat > target.txt << 'EOF'",
        "Your content here",
        'with "quotes" and $variables left literal',
        "EOF",
        "```",
        "",
        "### Insert content starting after a line",
        "```bash",
        "INSERTFILE=$(mktemp)",
        "cat > \"$INSERTFILE\" << 'EOF'",
        "Content to insert",
        "EOF",
        "TMPFILE=$(mktemp)",
        'sed -e "${LINE}r $INSERTFILE" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt',
        'rm "$INSERTFILE"',
        "```",
        "",
        "### Replace a range of lines",
        "```bash",
        "INSERTFILE=$(mktemp)",
        "cat > \"$INSERTFILE\" << 'EOF'",
        "Replacement content",
        "EOF",
        "TMPFILE=$(mktemp)",
        'sed -e "${END}r $INSERTFILE" -e "${START},${END}d" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt',
        'rm "$INSERTFILE"',
        "```",
        "",
        "### Delete a range of lines",
        "```bash",
        "TMPFILE=$(mktemp)",
        'sed -e "${START},${END}d" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt',
        "```",
      ]
    : []),
];

export const subagentPromptExpectation = ({
  roleLi,
  mcpServersLis,
  includeWrite,
}: {
  roleLi: string;
  mcpServersLis: string;
  includeWrite: boolean;
}) =>
  [
    "# [lasso] Base system prompt",
    "",
    "## [lasso] Core principles",
    "",
    roleLi,
    "",
    "## [lasso] Mail",
    "",
    "- Mail is a message one session sends another. Mail is addressed by session id and sent with the `send_mail` tool.",
    "- Mail arrives automatically as a user message before the next step of your turn. Never poll for mail with the `bash` tool.",
    "- Your parent session id is parent-session: it is also in `LASSO_PARENT_SESSION_ID` and in the row the `list_sessions` tool shows as your parent.",
    "- Your harness mails your parent when you finish or fail.",
    "- Never send Mail to the parent that your harness will send automatically. Instead, Mail your parent to ask a question you cannot answer yourself, or to say you are blocked.",
    "",
    "## [lasso] Web search",
    "",
    ...webSearchLis,
    "",
    "## [lasso] MCP Servers",
    "",
    mcpServersLis,
    ...bashInstructionsLis(includeWrite),
  ].join("\n");
