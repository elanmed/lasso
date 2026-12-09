import os from "node:os";
import crypto from "node:crypto";
import { mock } from "node:test";
import assert from "node:assert/strict";
import readline from "node:readline/promises";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { type ChildProcess } from "node:child_process";
import { stdin } from "node:process";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { type LanguageModelUsage, type ModelMessage, type ToolSet } from "ai";
import { type MCPClient } from "@ai-sdk/mcp";
import { baseBatFlags, markdownBatFlags } from "./printing.ts";
import {
  aiDeps,
  childProcessDeps,
  dbDeps,
  fsDeps,
  mcpDeps,
  processDeps,
  randomDeps,
} from "./deps.ts";
import type { CliOptions } from "./cli.ts";
import {
  closeDatabase,
  insertSession,
  insertSessionHistoryMessages,
  listNewMail,
  replaceSessionHistory,
  type SessionHistory,
} from "./storage.ts";
import { getGlobalConfigPath } from "./paths.ts";
import { initKeypress } from "./app.ts";
import type { ToolCall } from "./tools.ts";
import {
  cancelApiStreamForSteering,
  initSigInt,
  mutedStdout,
  type PagerAnchor,
} from "./commands.ts";
import {
  listProcesses,
  runInBackground,
  stopAllProcesses,
  type EndedProcess,
  type RunInBackgroundOptions,
} from "./supervisor.ts";
import {
  actions,
  getState,
  type MCPToolSet,
  type MCPToolSets,
} from "./state.ts";
import {
  type Key,
  type Mcp,
  type ModelMessage as SchemasModelMessage,
  type TranscriptEntry,
  type SdkProvider,
} from "./schemas.ts";
import { splitMessagesToCompact } from "./compaction.ts";
import { shellQuote } from "./utils.ts";
import { runTurn } from "./turn.ts";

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

export function mockStderrWrites() {
  const writes: string[] = [];
  mock.method(processDeps.stderr, "write", (out: string) => {
    writes.push(out);
  });
  return () => writes;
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

export function addStoredSession({
  sessionId,
  startedAt,
  messages,
  transcript,
}: {
  sessionId: string;
  startedAt: number;
  messages: ModelMessage[];
  transcript: TranscriptEntry[];
}) {
  return replaceSessionHistory({
    sessionId,
    startedAt,
    messages,
    summaries: [],
    transcript,
  });
}

export function addSavedSessionRows(sessionId: string, startedAt: number) {
  insertSessionHistoryMessages({
    sessionId,
    startedAt,
    messages: [],
    transcript: [],
  });
}

export function addSavedSessionInfo(sessionId: string, startedAt: number) {
  actions.session.setSavedSessions(
    [...getState().session.savedSessions, { sessionId, startedAt }].toSorted(
      (a, b) => b.startedAt - a.startedAt,
    ),
  );
}

export function addSavedSession(
  sessionId: string,
  startedAt: number,
  history: SessionHistory,
) {
  replaceSessionHistory({
    sessionId,
    startedAt,
    messages: history.messages,
    summaries: history.summaries,
    transcript: history.transcript,
  });
  addSavedSessionInfo(sessionId, startedAt);
}

const ANSI_ESCAPE_PATTERN =
  // eslint-disable-next-line no-control-regex
  /\x1b\[[0-9;]*m/g;

export function stripAnsi(str: string): string {
  return str.replace(ANSI_ESCAPE_PATTERN, "");
}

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

export function makeSlashCommand(name = "cwd") {
  return {
    name,
    filePath: `/test/.lasso/commands/${name}.md`,
    content: name,
  };
}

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

export function makeTerminalRl() {
  const input = new PassThrough();
  const rl = readline.createInterface({
    input,
    output: mutedStdout,
    terminal: true,
  });
  actions.terminal.setRl(rl);
  return { rl, input };
}

export function getTestRl() {
  const rl = getState().terminal.rl;
  assert(rl !== null);
  return rl;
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

export function countTableRows(database: DatabaseSync, table: string) {
  const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
  return Number(row?.["count"]);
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
  mock.method(processDeps.stderr, "write", () => true);
  mock.method(childProcessDeps, "execFile", () => "");
  mock.method(childProcessDeps, "spawn", () => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("exit"));
    return child as unknown as ChildProcess;
  });
  mock.method(childProcessDeps, "spawnSync", () => ({
    status: 0,
    stdout: "",
    stderr: "",
  }));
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

export function makeFakeFetch(
  opts: {
    ok?: boolean;
    status?: number;
    statusText?: string;
    text?: string;
    json?: unknown;
    error?: Error;
    onRequest?: (init: RequestInit | undefined) => void;
  } = {},
) {
  return (...args: Parameters<typeof fetch>) => {
    opts.onRequest?.(args[1]);
    if (opts.error !== undefined) return Promise.reject(opts.error);
    const response = {
      ok: opts.ok ?? true,
      status: opts.status,
      statusText: opts.statusText,
      text: () => Promise.resolve(opts.text ?? ""),
      json: () => Promise.resolve(opts.json),
    };
    return Promise.resolve(response as Response);
  };
}

export function getPrepareStep(options: Record<string, unknown>) {
  return options["prepareStep"] as
    | ((step: { stepNumber: number }) => Promise<{ messages: ModelMessage[] }>)
    | undefined;
}

export function getToolExecutionStartCallback(
  options: Record<string, unknown>,
) {
  return options["onToolExecutionStart"] as (arg: {
    toolCall: ToolCall;
  }) => Promise<void>;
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

async function executeTurnTool(
  options: Record<string, unknown>,
  name: string,
  input: Record<string, unknown>,
) {
  const tool = getCapturedTool(options, name);
  const execute = tool.execute as (
    input: Record<string, unknown>,
    callOptions: { abortSignal: AbortSignal },
  ) => Promise<unknown>;
  return execute(input, {
    abortSignal: options["abortSignal"] as AbortSignal,
  });
}

export async function expectChildSurvivesAbortedTurn({
  cancelForSteering,
}: {
  cancelForSteering: boolean;
}) {
  const { children } = mockBackgroundSpawn({ pid: 4_242 });
  const signals = mockProcessKill();
  mock.method(
    aiDeps,
    "generateText",
    async (options: Record<string, unknown>) => {
      await executeTurnTool(options, "launch_subagent", {
        prompt: "port the parser",
        model: "subagent-model",
      });
      if (cancelForSteering) cancelApiStreamForSteering();
      return failGenerateTextStep(options, makeAbortError());
    },
  );

  await runTurn("hello");

  assert(children[0] !== undefined);
  assert.deepStrictEqual(signals, []);
  assert.deepStrictEqual(
    listProcesses().map(({ isRunning }) => isRunning),
    [true],
  );
}

export function getContextOverheadWarning(percent: string) {
  return `${YELLOW}▲ The current set of context, skills, and tools is ${percent} of the 100,000 token context window!

Lasso reserves 25% of the context window for compacted summaries with the assumption that at most 70% of the context window will be used for input overhead. As is, the input overhead is large enough to break this assumption and, along with any user messages, may breach the llm's context window and cause API calls to be rejected. Consider converting some of your context to skills and minimizing MCP servers.${RESET}
`;
}

export function setupReportingChildRun() {
  testFs._files.set(
    getGlobalConfigPath(),
    JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
  );
  mockStdoutWrites();
  mockProcessExit();
  testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
  mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
}

export function mockHeadlessTask() {
  testFs._files.set(
    getGlobalConfigPath(),
    JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
  );
  mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
  mock.method(aiDeps, "generateText", () =>
    Promise.resolve(makeGenerateTextResult({ text: "the answer" })),
  );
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

export function mockReadlineQuestionResults(results: (string | Error)[]) {
  let resultIdx = 0;
  return mock.method(getTestRl(), "question", () => {
    const result = results[resultIdx];
    resultIdx = resultIdx + 1;
    assert(result !== undefined);
    if (result instanceof Error) return Promise.reject(result);
    return Promise.resolve(result);
  });
}

export function mockAbortableQuestion(
  answersAfterFirstCall: (string | Error)[] = [],
) {
  let callCount = 0;
  return mock.method(
    getTestRl(),
    "question",
    (_query: string, options: { signal: AbortSignal }) => {
      callCount = callCount + 1;
      const answer = answersAfterFirstCall[callCount - 2];
      if (answer instanceof Error) return Promise.reject(answer);
      if (answer !== undefined) return Promise.resolve(answer);
      return new Promise<string>((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          reject(makeAbortError("This operation was aborted"));
        });
      });
    },
  );
}

export function setupMailWait() {
  const callbacks = mockSetInterval();
  mockClearInterval(callbacks);
  const { rl, input } = makeTerminalRl();
  return { rl, input, callbacks };
}

export function pollNow(callbacks: (() => void)[]) {
  const poll = callbacks[0];
  assert(poll !== undefined);
  poll();
}

export function withDeadline<T>(promise: Promise<T>, fallback: T, ms: number) {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      resolve(fallback);
    }, ms);
    void promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

export function setupSigIntPrompt(
  answersAfterFirstCall: (string | Error)[] = [],
) {
  const emitter = new EventEmitter();
  const rl = makeFakeRl({
    on: (event: string, listener: () => void) => emitter.on(event, listener),
    emit: (event: string) => emitter.emit(event),
  });
  actions.terminal.setRl(rl);
  mockAbortableQuestion(answersAfterFirstCall);
  initSigInt(rl);
  return rl;
}

export function flushPromises() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

export function getCapturedToolNames(
  options: Record<string, unknown> | undefined,
) {
  const tools = options?.["tools"];
  assert.ok(typeof tools === "object" && tools !== null, "Expected tools");
  return Object.keys(tools);
}

export function getCapturedMessages(
  options: Record<string, unknown> | undefined,
) {
  const messages = options?.["messages"];
  assert.ok(Array.isArray(messages), "Expected messages in generateText call");
  return messages as ModelMessage[];
}

export function getCapturedMessageContent(
  options: Record<string, unknown> | undefined,
) {
  const content = getCapturedMessages(options)[0]?.content;
  assert.ok(typeof content === "string", "Expected string content");
  return content;
}

export function mockExec(opts: {
  stdout: string;
  error?: Error;
  once?: boolean;
}) {
  const { stdout, error, once } = opts;
  const impl = () => {
    if (error !== undefined) return Promise.reject(error);
    return Promise.resolve({ stdout, stderr: "" });
  };
  const m = mock.method(childProcessDeps, "exec", impl);
  if (once === true) {
    m.mock.mockImplementationOnce(impl);
  }
}

export function mockExecCalls(
  calls: { stdout: string; error?: Error }[],
  commands?: string[],
  onCall?: (cmd: string) => void,
) {
  const queue = [...calls];
  mock.method(childProcessDeps, "exec", (cmd: string) => {
    commands?.push(cmd);
    onCall?.(cmd);
    const call = queue.shift();
    if (call === undefined) {
      return Promise.reject(new Error("Unexpected exec call"));
    }
    const { stdout, error } = call;
    if (error !== undefined) return Promise.reject(error);
    return Promise.resolve({ stdout, stderr: "" });
  });
}

export function mockReloadDiffs(
  diffs: Record<string, string>,
  opts: {
    error?: Error;
    onDiff?: (prefix: string) => void;
  } = {},
) {
  mock.method(childProcessDeps, "exec", (cmd: string) => {
    if (cmd.startsWith("git rev-parse")) {
      return Promise.resolve({ stdout: "", stderr: "" });
    }
    if (cmd.startsWith("delta --version")) {
      return Promise.resolve({ stdout: "delta 0.18.2", stderr: "" });
    }
    const prefix = /lasso-(\w+)-before-/.exec(cmd)?.[1] ?? "";
    opts.onDiff?.(prefix);
    if (opts.error !== undefined) return Promise.reject(opts.error);
    return Promise.resolve({ stdout: diffs[prefix] ?? "", stderr: "" });
  });
}

export function mockReloadSnapshots(diffs: Record<string, string>) {
  const snapshots = new Map<string, string>();
  mockReloadDiffs(diffs, {
    onDiff: (prefix) => {
      snapshots.set(
        prefix,
        testFs._files.get(`/tmp/lasso-${prefix}-after-test-uuid.txt`) ?? "",
      );
    },
  });

  return {
    snapshots,
    getSnapshot: (prefix: string) => {
      const snapshot = snapshots.get(prefix);
      assert(snapshot !== undefined);
      return snapshot;
    },
  };
}

export function mockExecRecordingOptions() {
  const optionsCalls: unknown[] = [];
  mock.method(childProcessDeps, "exec", (_cmd: string, options: unknown) => {
    optionsCalls.push(options);
    return Object.assign(Promise.resolve({ stdout: "", stderr: "" }), {
      child: { stdin: undefined },
    });
  });
  return optionsCalls;
}

export function mockGenerateText(implementation: unknown) {
  mock.method(aiDeps, "generateText", implementation as never);
}

export function getParentMailBodies(parentSessionId: string) {
  return listNewMail(parentSessionId)?.map((item) => item.body);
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

export function makeToolCallMessages(
  toolCalls: { toolCallId: string; resultContents: string[] }[],
): SchemasModelMessage[] {
  return [
    {
      role: "assistant",
      content: toolCalls.map(({ toolCallId }) => ({
        type: "tool-call",
        toolCallId,
        toolName: "bash",
        input: { command: "ls" },
      })),
    },
    ...toolCalls.flatMap(({ toolCallId, resultContents }) =>
      resultContents.map((content) => ({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId,
            toolName: "bash",
            output: { type: "text", value: content },
          },
        ],
      })),
    ),
  ];
}

export function assertChunkLayout(
  messages: SchemasModelMessage[],
  chunkLengths: number[],
) {
  const chunks = splitMessagesToCompact(messages);
  assert.deepStrictEqual(
    chunks.map((chunk) => chunk.length),
    chunkLengths,
  );
  assert.deepStrictEqual(chunks.flat(), messages);
}

export function mockGenerateTextCapturingPrepareSteps(
  capturedMessages: ModelMessage[][],
) {
  let stepNumber = 0;
  return mock.method(
    aiDeps,
    "generateText",
    async (options: Record<string, unknown>) => {
      const prepareStep = getPrepareStep(options);
      if (prepareStep !== undefined) {
        capturedMessages.push((await prepareStep({ stepNumber })).messages);
        stepNumber = stepNumber + 1;
      }
      return makeGenerateTextResult();
    },
  );
}

export function getCapturedTool(
  options: Record<string, unknown> | undefined,
  name: string,
): ToolSet[string] {
  assert.ok(options !== undefined, `Expected generateText call for ${name}`);
  const tools = options["tools"] as ToolSet | undefined;
  assert.ok(tools !== undefined, `Expected tools in generateText options`);
  const tool = tools[name];
  assert.ok(
    tool !== undefined,
    `Expected tool ${name} in generateText options`,
  );
  return tool;
}

export function mockClipboardPaste(stdout: string) {
  mock.method(os, "platform", () => "linux");
  mockExec({ stdout });
}

export function mockClipboardPasteFailure(error: Error) {
  mock.method(os, "platform", () => "linux");
  mockExec({ stdout: "", error });
}
interface SpawnSyncResult {
  status: number | null;
  stdout?: string;
  stderr?: string;
}

export function mockSpawnSync(
  opts: {
    result?: SpawnSyncResult;
    error?: Error;
    echoInput?: boolean;
  } = {},
) {
  const { result, error, echoInput } = opts;
  mock.method(
    childProcessDeps,
    "spawnSync",
    (_cmd: string, _args: readonly string[], options: { input?: string }) => {
      if (error !== undefined) {
        throw error;
      }
      if (echoInput === true) {
        return {
          status: 0,
          stdout: options.input ?? "",
          stderr: "",
        };
      }
      return result;
    },
  );
}

export function mockUserInputSpawn({
  autoExit = true,
  spawnError,
}: { autoExit?: boolean; spawnError?: Error } = {}) {
  const spawned: string[] = [];
  const spawnArgs: string[][] = [];
  const spawnOptions: unknown[] = [];
  const children: EventEmitter[] = [];
  mock.method(
    childProcessDeps,
    "spawn",
    (cmd: string, args: readonly string[], options: unknown) => {
      spawned.push(cmd);
      spawnArgs.push([...args]);
      spawnOptions.push(options);
      const child = new EventEmitter();
      children.push(child);
      if (autoExit) {
        queueMicrotask(() =>
          spawnError === undefined
            ? child.emit("exit", 0, null)
            : child.emit("error", spawnError),
        );
      }
      return child as unknown as ChildProcess;
    },
  );
  return { spawned, spawnArgs, spawnOptions, children };
}

export function collectProcessExits() {
  const ended: EndedProcess[] = [];
  return {
    ended,
    onExit: (process: EndedProcess) => ended.push(process),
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
  unref: () => void;
}

export function mockBackgroundSpawn({
  pid = 4_242,
  withPid = true,
  pidStep = 1,
}: { pid?: number; withPid?: boolean; pidStep?: number } = {}) {
  const spawnCalls: { command: string; options: unknown }[] = [];
  const children: FakeBackgroundChild[] = [];
  mock.method(
    childProcessDeps,
    "spawn",
    (command: string, options: unknown) => {
      spawnCalls.push({ command, options });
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
        unref: () => undefined,
      });
      const emit = child.emit.bind(child);
      child.emit = (event: string, ...args: unknown[]) => {
        const result = emit(event, ...args);
        if (event === "exit") emit("close", ...args);
        return result;
      };
      children.push(child);
      return child as unknown as ChildProcess;
    },
  );
  return { spawnCalls, children };
}

export function mockPagerSpawn({ spawnError }: { spawnError?: Error } = {}) {
  const spawned: string[] = [];
  const spawnOptions: unknown[] = [];
  const unlinked: string[] = [];
  mock.method(childProcessDeps, "spawn", (cmd: string, options: unknown) => {
    spawned.push(cmd);
    spawnOptions.push(options);
    const child = new EventEmitter();
    queueMicrotask(() =>
      spawnError === undefined
        ? child.emit("exit")
        : child.emit("error", spawnError),
    );
    return child as unknown as ChildProcess;
  });
  mock.method(fsDeps, "unlink", (path: string) => {
    unlinked.push(path);
    return Promise.resolve();
  });
  return { spawned, spawnOptions, unlinked };
}

export function mockPager() {
  const { spawned } = mockPagerSpawn();
  testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
  return { spawned };
}

export function assertConfigPage({
  appliedJson,
  argvYaml,
  localYaml,
  globalYaml,
}: {
  appliedJson: string;
  argvYaml: string;
  localYaml: string;
  globalYaml: string;
}) {
  assert.deepStrictEqual(
    testFs._files.get(getState().terminal.tempFilePaths.pager),
    `# Applied config\n\n\`\`\`json\n${appliedJson}\n\`\`\`\n\n# Config from argv\n\n\`\`\`yaml\n${argvYaml}\n\`\`\`\n\n# Local config from path: /test-cwd/.lasso/settings.yaml\n\n\`\`\`yaml\n${localYaml}\n\`\`\`\n\n# Global config from path: /fake-home/.config/lasso/settings.yaml\n\n\`\`\`yaml\n${globalYaml}\n\`\`\`\n\n`,
  );
}

export function mockEditorSpawn(
  onSpawn?: (cmd: string, child: EventEmitter) => void,
) {
  const spawned: string[] = [];
  mock.method(childProcessDeps, "spawn", (cmd: string) => {
    spawned.push(cmd);
    const child = new EventEmitter();
    queueMicrotask(() => {
      onSpawn?.(cmd, child);
      child.emit("exit");
    });
    return child as unknown as ChildProcess;
  });
  return { spawned };
}

export function mockRecording({
  chunk = "fake recording",
  spawnError,
}: { chunk?: string; spawnError?: Error } = {}) {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const killSignals: string[] = [];
  const child = Object.assign(new EventEmitter(), {
    stdout,
    stderr,
    kill: (signal?: string) => {
      killSignals.push(signal ?? "");
      stdout.emit("data", Buffer.from(chunk));
      const lastCall = spawnCalls[spawnCalls.length - 1];
      const outputArg = lastCall?.args[lastCall.args.length - 1];
      if (typeof outputArg === "string") {
        testFs._files.set(outputArg, chunk);
      }
      child.emit("close", 0, signal ?? null);
    },
  }) as unknown as ChildProcess;
  const spawnCalls: {
    file: string;
    args: string[];
    options: unknown;
  }[] = [];
  mock.method(
    childProcessDeps,
    "spawn",
    (file: string, args: string[], options: unknown) => {
      spawnCalls.push({ file, args, options });
      process.nextTick(() =>
        spawnError === undefined
          ? child.emit("spawn")
          : child.emit("error", spawnError),
      );
      return child;
    },
  );
  return { child, stdout, stderr, spawnCalls, killSignals };
}

export function mockTranscription(text: string) {
  const transcribeCalls: {
    audio: Buffer;
    model: unknown;
    abortSignal?: AbortSignal;
  }[] = [];
  mock.method(aiDeps, "transcribe", (args: unknown) => {
    transcribeCalls.push(args as { audio: Buffer; model: unknown });
    return Promise.resolve({ text });
  });
  return { transcribeCalls };
}

export function first<T>(array: T[]): T {
  const [item] = array;
  assert(item !== undefined);
  return item;
}

export function batPagerCmd(
  tempFile: string,
  anchor: PagerAnchor,
  contentType: "diff" | "markdown",
) {
  const batFlags =
    contentType === "diff"
      ? baseBatFlags()
      : baseBatFlags().concat(markdownBatFlags);
  const pagerOverride = anchor === "end" ? ` --pager "less -R +G"` : "";
  return `bat ${batFlags.join(" ")} --paging=always${pagerOverride} ${shellQuote(tempFile)}`;
}

export function setupSuspendTests() {
  const rawModeArgs: boolean[] = [];
  mock.method(processDeps.stdin, "setRawMode", (rawMode: boolean) => {
    rawModeArgs.push(rawMode);
  });

  const killedSignals = mockProcessKill();

  const nextTickCallbacks: (() => void)[] = [];
  mock.method(processDeps, "nextTick", (callback: () => void) => {
    nextTickCallbacks.push(callback);
  });

  const waitedSignals: NodeJS.Signals[] = [];
  const resumeListeners: (() => void)[] = [];
  mock.method(
    processDeps,
    "once",
    (signal: NodeJS.Signals, listener: () => void) => {
      waitedSignals.push(signal);
      resumeListeners.push(listener);
      return process;
    },
  );

  const promptArgs: (boolean | undefined)[] = [];
  const suspendListeners: (() => void)[] = [];
  const rl = makeFakeRl({
    prompt: (preserveCursor?: boolean) => {
      promptArgs.push(preserveCursor);
    },
    on: (_event: string, listener: () => void) => {
      suspendListeners.push(listener);
    },
  });

  const getListener = (listeners: (() => void)[]) => {
    const listener = listeners[0];
    assert(listener !== undefined);
    return listener;
  };

  return {
    flushNextTick: () => {
      for (const callback of nextTickCallbacks.splice(0)) callback();
    },
    killedSignals,
    promptArgs,
    rawModeArgs,
    resume: () => {
      getListener(resumeListeners)();
    },
    rl,
    suspend: () => {
      getListener(suspendListeners)();
    },
    waitedSignals,
  };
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

export function makeCliOptions(overrides: Partial<CliOptions> = {}) {
  return {
    mode: "oneshot" as const,
    readOnly: false,
    cliConfig: {},
    ...overrides,
  };
}

export function expectSigtermExit() {
  assert.throws(() => {
    process.emit("SIGTERM");
  }, /process.exit called/);
}

export async function waitUntil(condition: () => boolean) {
  for (let attempt = 0; attempt < 1_000; attempt++) {
    if (condition()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("Condition was never met");
}

export function mockStdinFlow() {
  mock.method(stdin, "pause", () => stdin);
  mock.method(stdin, "resume", () => stdin);
}

export function mockSetInterval() {
  const callbacks: (() => void)[] = [];
  mock.method(globalThis, "setInterval", (cb: () => void) => {
    callbacks.push(cb);
    return callbacks.length as unknown as ReturnType<typeof setInterval>;
  });
  return callbacks;
}

export function mockSetTimeout() {
  const callbacks: (() => void)[] = [];
  mock.method(globalThis, "setTimeout", (cb: () => void) => {
    callbacks.push(cb);
    const handle: ReturnType<typeof setTimeout> = Object.assign(
      {},
      { unref: () => undefined },
    ) as unknown as ReturnType<typeof setTimeout>;
    return handle;
  });
  return callbacks;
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

export function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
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

export function mockGitLsFilesRejection() {
  mock.method(
    fsDeps,
    "gitLsFiles",
    () => Promise.reject(new Error("git failed")) as unknown as string[],
  );
}

export function setMcps(...names: string[]) {
  const mcps: Record<string, Mcp> = {};
  for (const name of names) {
    mcps[name] = { type: "http", url: "not-a-url" };
  }
  actions.config.setMcps(mcps);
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
