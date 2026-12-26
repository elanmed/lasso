import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import os from "node:os";
import { stdin } from "node:process";
import {
  getAvailableSlashCommands,
  getCustomSlashCommandsStr,
  openWithPager,
  shouldMuteStdout,
  mutedStdout,
  recordAndTranscribeInput,
  shouldResolveSlashCommand,
  newCommand,
  printTokens,
  pageSkills,
  pageContext,
  pageCommands,
  pageEditStr,
  spawnAndReadEditorContent,
  isPrintableCharacter,
  fork,
  printSessionId,
  initStdin,
  padScreenToBottom,
  initSigInt,
  initSigTstp,
  recordInput,
  transcribeInput,
  pageSummaries,
  pageTools,
  pageHistory,
  pageMail,
  pageLiveSessions,
  pageProcesses,
  pageSubagents,
  pageSavedSessions,
  pageLastMessage,
  pageLastResponse,
  pageLastDiff,
  printKeymaps,
  getAvailableCommandsStr,
  steerCommand,
  getStrFromAssistantContent,
  isApiStreamCancelledForSteering,
  slashCommandDescriptors,
  type PagerAnchor,
} from "./commands.ts";
import { actions, getState } from "./state.ts";
import {
  setupTestContext,
  resetTestState,
  testFs,
  mockStdoutWrites,
  BLUE,
  RESET,
  YELLOW,
  GREY,
  makeMcpTool,
  makeFakeRl,
  makeAbortError,
  testProcessArgv,
  testProcessEnv,
  makeFakeMcpClient,
  GREEN,
  PURPLE,
  RED,
  BOLD,
  BOLD_RESET,
  mockSetInterval,
  mockClearInterval,
  makeErrnoError,
  mockExecaCalls,
  fakeExecaError,
  fakeExecaSubprocess,
  setMcpClients,
  setTokenBreakdownMcps,
  setTokenBreakdownSkills,
  mockExecaSyncSuccess,
  mockMcpClients,
  makeFakeMcpToolSet,
  addSessionRow,
  mockBackgroundSpawn,
  mockSessionId,
  mockSessionIds,
  startBackgroundProcess,
  setupKeypressTests,
  makeFakeRlWithWrites,
  mockSetTimeout,
  fireTimeout,
  delegateExeca,
  isInteractiveExecaCall,
  mockEditorInPane,
  mockEditorSpawn,
  mockTmuxCalls,
  mockFailingDatabase,
  waitUntil,
  mockProcessKill,
  getBatState,
  flushPromises,
} from "./test-helpers.ts";
import { reportProcessExit, sendMail } from "./mail.ts";
import { registerSession } from "./sessions.ts";
import {
  insertMail,
  insertSessionHistoryMessages,
  listNewMail,
  loadSessionHistory,
  replaceSessionHistory,
  setLastReadMailId,
  type SessionHistory,
} from "./storage.ts";
import { fsDeps, aiDeps, execaDeps, processDeps } from "./deps.ts";
import { baseBatFlags, markdownBatFlags, print } from "./printing.ts";
import { shellQuote, sleep } from "./utils.ts";
import { getGlobalContextDir, getGlobalConfigPath } from "./paths.ts";
import { defaultConfig, interruptContent, type Key } from "./schemas.ts";
import { armDing } from "./ding.ts";
import { initState, resolveSlashCommand } from "./app.ts";
import { getRequestInputCharLength } from "./tokens.ts";

function addSavedSession(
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

function addSavedSessionInfo(sessionId: string, startedAt: number) {
  actions.session.setSavedSessions(
    [...getState().session.savedSessions, { sessionId, startedAt }].toSorted(
      (a, b) => b.startedAt - a.startedAt,
    ),
  );
}

function batPagerCmd(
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

function getContextOverheadWarning(percent: string) {
  return `${YELLOW}▲ The current set of context, skills, and tools is ${percent} of the 100,000 token context window!

Lasso reserves 25% of the context window for compacted summaries with the assumption that at most 70% of the context window will be used for input overhead. As is, the input overhead is large enough to break this assumption and, along with any user messages, may breach the llm's context window and cause API calls to be rejected. Consider converting some of your context to skills and minimizing MCP servers.${RESET}
`;
}

function mockClipboardPaste(stdout: string) {
  mock.method(os, "platform", () => "linux");
  mockExecaCalls([{ stdout }]);
}

function mockClipboardPasteFailure(error: Error) {
  mock.method(os, "platform", () => "linux");
  mockExecaCalls([{ error }]);
}

function mockPager() {
  const { spawned } = mockPagerSpawn();
  testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
  return { spawned };
}

function mockPagerSpawn({
  spawnError,
  exitCode,
  onSpawn,
}: {
  spawnError?: Error;
  exitCode?: number;
  onSpawn?: () => void;
} = {}) {
  const spawned: string[] = [];
  const spawnOptions: unknown[] = [];
  const unlinked: string[] = [];
  mock.method(execaDeps, "execa", ((cmd: string, options?: unknown) => {
    if (!isInteractiveExecaCall(options)) {
      return fakeExecaSubprocess({
        result: { stdout: "", stderr: "", exitCode: 0 },
      });
    }
    spawned.push(cmd);
    spawnOptions.push(options);
    onSpawn?.();
    if (spawnError !== undefined) {
      return fakeExecaSubprocess({
        result: fakeExecaError({ message: spawnError.message }),
      });
    }
    if (exitCode !== undefined) {
      return fakeExecaSubprocess({ result: { failed: true, exitCode } });
    }
    return fakeExecaSubprocess({ result: { failed: false } });
  }) as never);
  mock.method(fsDeps, "unlink", (path: string) => {
    unlinked.push(path);
    return Promise.resolve();
  });
  return { spawned, spawnOptions, unlinked };
}

function mockRecording({
  chunk = "fake recording",
  spawnError,
}: { chunk?: string; spawnError?: Error } = {}) {
  const nodeChildProcess = new EventEmitter();
  const killSignals: string[] = [];
  const spawnCalls: {
    file: string;
    args: string[];
    options: unknown;
  }[] = [];
  let settle: (result: object) => void = () => undefined;
  const finished = new Promise<object>((resolve) => {
    settle = resolve;
  });
  const subprocess = Object.assign(finished, {
    kill: (signal?: string) => {
      killSignals.push(signal ?? "");
      const lastCall = spawnCalls[spawnCalls.length - 1];
      const outputArg = lastCall?.args[lastCall.args.length - 1];
      if (typeof outputArg === "string") {
        testFs._files.set(outputArg, chunk);
      }
      settle({ failed: true, exitCode: undefined, signal: "SIGINT" });
      return true;
    },
    nodeChildProcess,
  });
  const delegate = delegateExeca();
  mock.method(execaDeps, "execa", ((
    file: string,
    args: string[],
    options: unknown,
  ) => {
    if (file !== "sox") return delegate(file, args, options);
    spawnCalls.push({ file, args, options });
    process.nextTick(() => {
      if (spawnError === undefined) {
        nodeChildProcess.emit("spawn");
        return;
      }
      nodeChildProcess.emit("error", spawnError);
      settle({ failed: true, exitCode: undefined });
    });
    return subprocess;
  }) as never);
  return { spawnCalls, killSignals };
}

function mockBatProbes(probes: ({ stdout: string } | { error: Error })[]) {
  const queue = [...probes];
  const delegate = delegateExeca();
  mock.method(execaDeps, "execa", ((
    file: string,
    args?: unknown,
    options?: unknown,
  ) => {
    if (file !== "bat") return delegate(file, args, options);
    const probe = queue.shift();
    if (probe === undefined) {
      return fakeExecaSubprocess({
        error: new Error("Unexpected bat probe"),
      });
    }
    if ("error" in probe) return fakeExecaSubprocess({ error: probe.error });
    return fakeExecaSubprocess({
      result: { stdout: probe.stdout, stderr: "", exitCode: 0 },
    });
  }) as never);
}

function mockReloadDiffs(
  diffs: Record<string, string>,
  opts: {
    error?: Error;
    onDiff?: (prefix: string) => void;
  } = {},
) {
  const pagerCommands: string[] = [];
  mock.method(execaDeps, "execa", ((file: string, options?: unknown) => {
    if (file === "git") {
      return fakeExecaSubprocess({
        result: { stdout: "", stderr: "", exitCode: 0 },
      });
    }
    if (file === "delta") {
      return fakeExecaSubprocess({
        result: { stdout: "delta 0.18.2", stderr: "", exitCode: 0 },
      });
    }
    if (isInteractiveExecaCall(options)) {
      pagerCommands.push(file);
      return fakeExecaSubprocess({ result: { failed: false } });
    }
    const prefix = /lasso-(\w+)-before-/.exec(file)?.[1];
    if (prefix === undefined) {
      return fakeExecaSubprocess({
        result: { stdout: "", stderr: "", exitCode: 0 },
      });
    }
    opts.onDiff?.(prefix);
    if (opts.error !== undefined) {
      return fakeExecaSubprocess({ result: opts.error });
    }
    return fakeExecaSubprocess({
      result: { stdout: diffs[prefix] ?? "", stderr: "", exitCode: 0 },
    });
  }) as never);
  return { pagerCommands };
}

function mockReloadSnapshots(diffs: Record<string, string>) {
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

function mockTranscription(text: string) {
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

function setupSuspendTests() {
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

const ANSI_ESCAPE_PATTERN =
  // eslint-disable-next-line no-control-regex
  /\x1b\[[0-9;]*m/g;

function stripAnsi(str: string): string {
  return str.replace(ANSI_ESCAPE_PATTERN, "");
}

function assertConfigPage({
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
    `# Applied config

\`\`\`json
${appliedJson}
\`\`\`

# Config from argv

\`\`\`yaml
${argvYaml}
\`\`\`

# Local config from path: /test-cwd/.lasso/settings.yaml

\`\`\`yaml
${localYaml}
\`\`\`

# Global config from path: /fake-home/.config/lasso/settings.yaml

\`\`\`yaml
${globalYaml}
\`\`\`

`,
  );
}

afterEach(() => {
  stdin.pause();
});

describe("built-in slash command descriptors", () => {
  beforeEach(() => {
    setupTestContext();
    actions.terminal.setRl(makeFakeRl({ line: "" }));
  });

  it("prints usage for every command that does not take arguments", async () => {
    for (const command of Object.keys(slashCommandDescriptors)) {
      if (command === "fork") continue;

      const getWrites = mockStdoutWrites();
      const result = await resolveSlashCommand(`/${command} unexpected`);
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Usage: /${command}${RESET}\n`,
      ]);
    }
  });
});

describe("repeat", () => {
  beforeEach(() => {
    setupTestContext();
    actions.terminal.setRl(makeFakeRl({ line: "" }));
  });

  it("returns the last user message and prints nothing", async () => {
    actions.conversation.setLastUserMessage("hello");
    const getWrites = mockStdoutWrites();

    const result = await resolveSlashCommand("/repeat");

    assert.strictEqual(result, "hello");
    assert.deepStrictEqual(getWrites(), []);
  });

  it("warns when there is no user message to repeat", async () => {
    const getWrites = mockStdoutWrites();

    const result = await resolveSlashCommand("/repeat");

    assert.strictEqual(result, null);
    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ No user message to repeat${RESET}\n`,
      "\n",
    ]);
  });
});

describe("getAvailableSlashCommands", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("returns an empty array", () => {
    it("returns empty array when no commands found", async () => {
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, []);
    });

    it("returns empty array when glob throws", async () => {
      mock.method(fsDeps, "glob", () =>
        Promise.reject(new Error("permission denied")),
      );
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, []);
    });

    it("returns empty array when glob returns empty", async () => {
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", []);
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, []);
    });
  });

  describe("returns commands", () => {
    it("resolves a relative glob against the project directory", async () => {
      actions.config.setSlashCommandGlobs({
        include: ["custom-commands/**/*.md"],
        exclude: [],
      });
      testFs._globResults.set("/test-cwd/custom-commands/**/*.md", [
        "/test-cwd/custom-commands/foo.md",
      ]);
      testFs._files.set("/test-cwd/custom-commands/foo.md", "custom content");

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, [
        {
          name: "foo",
          filePath: "/test-cwd/custom-commands/foo.md",
          content: "custom content",
        },
      ]);
    });

    it("loads a command matched by an include glob", async () => {
      actions.config.setSlashCommandGlobs({
        include: ["/custom-commands/**/*.md"],
        exclude: [],
      });
      testFs._globResults.set("/custom-commands/**/*.md", [
        "/custom-commands/foo.md",
      ]);
      testFs._files.set("/custom-commands/foo.md", "custom content");
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, [
        {
          name: "foo",
          filePath: "/custom-commands/foo.md",
          content: "custom content",
        },
      ]);
    });

    it("returns commands from local and global dirs", async () => {
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/help.md",
      ]);
      testFs._globResults.set("/fake-home/.config/lasso/commands/**/*.md", [
        "/fake-home/.config/lasso/commands/status.md",
      ]);
      testFs._files.set("/test-cwd/.lasso/commands/help.md", "help content");
      testFs._files.set(
        "/fake-home/.config/lasso/commands/status.md",
        "status content",
      );
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, [
        {
          name: "help",
          filePath: "/test-cwd/.lasso/commands/help.md",
          content: "help content",
        },
        {
          name: "status",
          filePath: "/fake-home/.config/lasso/commands/status.md",
          content: "status content",
        },
      ]);
    });

    it("deduplicates by name keeping first occurrence", async () => {
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/help.md",
      ]);
      testFs._globResults.set("/fake-home/.config/lasso/commands/**/*.md", [
        "/fake-home/.config/lasso/commands/help.md",
      ]);
      testFs._files.set("/test-cwd/.lasso/commands/help.md", "local content");
      testFs._files.set(
        "/fake-home/.config/lasso/commands/help.md",
        "global content",
      );
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, [
        {
          name: "help",
          filePath: "/test-cwd/.lasso/commands/help.md",
          content: "local content",
        },
      ]);
    });

    it("expands a leading tilde in an include glob", async () => {
      actions.config.setSlashCommandGlobs({
        include: ["~/my-commands/**/*.md"],
        exclude: [],
      });
      testFs._globResults.set("/fake-home/my-commands/**/*.md", [
        "/fake-home/my-commands/tilde.md",
      ]);
      testFs._files.set("/fake-home/my-commands/tilde.md", "tilde content");

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, [
        {
          name: "tilde",
          filePath: "/fake-home/my-commands/tilde.md",
          content: "tilde content",
        },
      ]);
    });

    it("warns when an include glob matches no files", async () => {
      actions.config.setSlashCommandGlobs({
        include: ["/nothing/**/*.md"],
        exclude: [],
      });
      testFs._globResults.set("/nothing/**/*.md", []);

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "The slash command glob `/nothing/**/*.md` matched no files",
      ]);
    });

    it("drops a command matched by an exclude glob, including one under a built-in dir", async () => {
      actions.config.setSlashCommandGlobs({
        include: [],
        exclude: ["**/.lasso/commands/skip.md"],
      });
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/skip.md",
        "/test-cwd/.lasso/commands/keep.md",
      ]);
      testFs._files.set("/test-cwd/.lasso/commands/skip.md", "skip content");
      testFs._files.set("/test-cwd/.lasso/commands/keep.md", "keep content");

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, [
        {
          name: "keep",
          filePath: "/test-cwd/.lasso/commands/keep.md",
          content: "keep content",
        },
      ]);
    });

    it("surfaces a global command when its local copy is excluded", async () => {
      actions.config.setSlashCommandGlobs({
        include: [],
        exclude: ["**/.lasso/commands/help.md"],
      });
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/help.md",
      ]);
      testFs._globResults.set("/fake-home/.config/lasso/commands/**/*.md", [
        "/fake-home/.config/lasso/commands/help.md",
      ]);
      testFs._files.set("/test-cwd/.lasso/commands/help.md", "local content");
      testFs._files.set(
        "/fake-home/.config/lasso/commands/help.md",
        "global content",
      );

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, [
        {
          name: "help",
          filePath: "/fake-home/.config/lasso/commands/help.md",
          content: "global content",
        },
      ]);
    });

    it("prefers higher-priority command directories across all sources", async () => {
      actions.config.setSlashCommandGlobs({
        include: ["/custom/commands/**/*.md"],
        exclude: [],
      });
      testFs._globResults.set("/custom/commands/**/*.md", [
        "/custom/commands/all.md",
      ]);
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/all.md",
        "/test-cwd/.lasso/commands/project-lasso.md",
      ]);
      testFs._globResults.set("/test-cwd/.agents/commands/**/*.md", [
        "/test-cwd/.agents/commands/all.md",
        "/test-cwd/.agents/commands/project-lasso.md",
        "/test-cwd/.agents/commands/project-agent.md",
      ]);
      testFs._globResults.set("/fake-home/.config/lasso/commands/**/*.md", [
        "/fake-home/.config/lasso/commands/all.md",
        "/fake-home/.config/lasso/commands/project-lasso.md",
        "/fake-home/.config/lasso/commands/project-agent.md",
        "/fake-home/.config/lasso/commands/global-lasso.md",
      ]);
      testFs._globResults.set("/fake-home/.agents/commands/**/*.md", [
        "/fake-home/.agents/commands/all.md",
        "/fake-home/.agents/commands/project-lasso.md",
        "/fake-home/.agents/commands/project-agent.md",
        "/fake-home/.agents/commands/global-lasso.md",
        "/fake-home/.agents/commands/global-agent.md",
      ]);

      for (const [path, content] of [
        ["/custom/commands/all.md", "custom"],
        ["/test-cwd/.lasso/commands/all.md", "project lasso"],
        ["/test-cwd/.lasso/commands/project-lasso.md", "project lasso"],
        ["/test-cwd/.agents/commands/all.md", "project agent"],
        ["/test-cwd/.agents/commands/project-lasso.md", "project agent"],
        ["/test-cwd/.agents/commands/project-agent.md", "project agent"],
        ["/fake-home/.config/lasso/commands/all.md", "global lasso"],
        ["/fake-home/.config/lasso/commands/project-lasso.md", "global lasso"],
        ["/fake-home/.config/lasso/commands/project-agent.md", "global lasso"],
        ["/fake-home/.config/lasso/commands/global-lasso.md", "global lasso"],
        ["/fake-home/.agents/commands/all.md", "global agent"],
        ["/fake-home/.agents/commands/project-lasso.md", "global agent"],
        ["/fake-home/.agents/commands/project-agent.md", "global agent"],
        ["/fake-home/.agents/commands/global-lasso.md", "global agent"],
        ["/fake-home/.agents/commands/global-agent.md", "global agent"],
      ] as const) {
        testFs._files.set(path, content);
      }

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, [
        {
          name: "all",
          filePath: "/custom/commands/all.md",
          content: "custom",
        },
        {
          name: "project-lasso",
          filePath: "/test-cwd/.lasso/commands/project-lasso.md",
          content: "project lasso",
        },
        {
          name: "project-agent",
          filePath: "/test-cwd/.agents/commands/project-agent.md",
          content: "project agent",
        },
        {
          name: "global-lasso",
          filePath: "/fake-home/.config/lasso/commands/global-lasso.md",
          content: "global lasso",
        },
        {
          name: "global-agent",
          filePath: "/fake-home/.agents/commands/global-agent.md",
          content: "global agent",
        },
      ]);
    });
  });

  describe("handles errors", () => {
    it("skips files that fail to read", async () => {
      mock.method(fsDeps, "readFile", (path: string) =>
        path.includes("bad")
          ? Promise.reject(new Error("read failed"))
          : Promise.resolve(Buffer.from("content").toString()),
      );
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/good.md",
        "/test-cwd/.lasso/commands/bad.md",
      ]);
      const result = await getAvailableSlashCommands();
      assert.deepStrictEqual(result, [
        {
          name: "good",
          filePath: "/test-cwd/.lasso/commands/good.md",
          content: "content",
        },
      ]);
    });

    it("warns when glob fails", async () => {
      mock.method(fsDeps, "glob", () =>
        Promise.reject(new Error("permission denied")),
      );
      const getWrites = mockStdoutWrites();

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to list the slash command files in `/test-cwd/.lasso/commands`, ignoring. Error: permission denied",
        "Failed to list the slash command files in `/test-cwd/.agents/commands`, ignoring. Error: permission denied",
        "Failed to list the slash command files in `/fake-home/.config/lasso/commands`, ignoring. Error: permission denied",
        "Failed to list the slash command files in `/fake-home/.agents/commands`, ignoring. Error: permission denied",
      ]);
    });

    it("warns when a slash command file cannot be read", async () => {
      mock.method(fsDeps, "readFile", (path: string) =>
        path.includes("bad")
          ? Promise.reject(new Error("read failed"))
          : Promise.resolve(Buffer.from("content").toString()),
      );
      testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
        "/test-cwd/.lasso/commands/bad.md",
      ]);
      const getWrites = mockStdoutWrites();

      const result = await getAvailableSlashCommands();

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to read the slash command file at `/test-cwd/.lasso/commands/bad.md`, ignoring. Error: read failed",
      ]);
    });
  });
});

describe("getCustomSlashCommandsStr", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("normalizes CRLF and strips trailing newlines from content", () => {
    actions.content.setSlashCommands([
      {
        name: "deploy",
        filePath: "/test-cwd/.lasso/commands/deploy.md",
        content: `line one\r
line two\r
\r
`,
      },
    ]);
    assert.strictEqual(
      getCustomSlashCommandsStr(),
      `# [lasso] Slash commands:

## /test-cwd/.lasso/commands/deploy.md

line one\r\nline two`,
    );
  });
});

describe("openWithPager", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  describe("openWithPager", () => {
    beforeEach(() => {
      setupTestContext();
    });

    let spawned: string[];
    let spawnOptions: unknown[];
    let unlinked: string[];

    beforeEach(() => {
      const pager = mockPagerSpawn();
      spawned = pager.spawned;
      spawnOptions = pager.spawnOptions;
      unlinked = pager.unlinked;
      actions.content.setBatAvailable(true);
    });

    describe("selects the pager", () => {
      it("closes the stdin gate while the pager owns the terminal", async () => {
        const gatesDuringPager: boolean[] = [];
        mockPagerSpawn({
          onSpawn: () =>
            gatesDuringPager.push(getState().terminal.isStdinGateClosed),
        });

        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        await flushPromises();

        assert.deepStrictEqual(
          {
            gatesDuringPager,
            gateClosedAfter: getState().terminal.isStdinGateClosed,
          },
          { gatesDuringPager: [true], gateClosedAfter: false },
        );
      });

      it("ignores per-view pager env vars in favor of LASSO_PAGER", async () => {
        testProcessEnv._set("LASSO_PAGER_HISTORY", "nano __FILE__");
        testProcessEnv._set("LASSO_PAGER", "bat __FILE__");
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(spawned[0], "bat /tmp/lasso-test-uuid.txt");
      });

      it("falls back to LASSO_PAGER env var", async () => {
        testProcessEnv._set("LASSO_PAGER", "bat __FILE__");
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(spawned[0], "bat /tmp/lasso-test-uuid.txt");
      });

      it("falls back to PAGER env var with quoted temp file", async () => {
        testProcessEnv._set("PAGER", "more");
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(spawned[0], `more '/tmp/lasso-test-uuid.txt'`);
      });

      it("falls back to bat", async () => {
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(
          spawned[0],
          batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
        );
      });

      it("opens at the end by overriding bat's pager", async () => {
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "end",
        });

        assert.deepStrictEqual(spawned, [
          `bat --style=plain --color=always --language md --italic-text=always --paging=always --pager "less -R +G" '/tmp/lasso-test-uuid.txt'`,
        ]);
      });

      it("opens at the end of a less fallback", async () => {
        actions.content.setBatAvailable(false);

        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "end",
        });

        assert.deepStrictEqual(spawned, [`less +G '/tmp/lasso-test-uuid.txt'`]);
      });

      it("substitutes the anchor into LASSO_PAGER", async () => {
        testProcessEnv._set("LASSO_PAGER", "less __ANCHOR__ __FILE__");

        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "end",
        });
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });

        assert.deepStrictEqual(spawned, [
          "less +G /tmp/lasso-test-uuid.txt",
          "less  /tmp/lasso-test-uuid.txt",
        ]);
      });

      it("leaves PAGER without the anchor", async () => {
        testProcessEnv._set("PAGER", "more");

        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "end",
        });

        assert.deepStrictEqual(spawned, [
          `more '/tmp/lasso-test-uuid.txt'`,
          `more '/tmp/lasso-test-uuid.txt'`,
        ]);
      });

      it("falls back to less when bat is unavailable", async () => {
        actions.content.setBatAvailable(false);
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(spawned[0], `less '/tmp/lasso-test-uuid.txt'`);
      });
    });

    describe("spawns the pager", () => {
      it("uses the pager path stored in state", async () => {
        actions.terminal.setTempFilePaths({
          editor: "/tmp/editor-state.txt",
          recorder: "/tmp/recorder-state.wav",
          pager: "/tmp/pager-state.txt",
        });
        testProcessEnv._set("LASSO_PAGER", "bat __FILE__");

        await openWithPager({
          initialContentStr: "content",
          contentType: "markdown",
          anchor: "start",
        });

        assert.strictEqual(spawned[0], "bat /tmp/pager-state.txt");
      });

      it("uses base bat flags without markdown flags for diff contentType", async () => {
        await openWithPager({
          initialContentStr: "",
          contentType: "diff",
          anchor: "start",
        });
        assert.strictEqual(
          spawned[0],
          batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "diff"),
        );
      });

      it("spawns pager with shell and inherit stdio", async () => {
        await openWithPager({
          initialContentStr: "",
          contentType: "markdown",
          anchor: "start",
        });
        assert.deepStrictEqual(
          { command: spawned[0], options: spawnOptions[0] },
          {
            command: batPagerCmd(
              "/tmp/lasso-test-uuid.txt",
              "start",
              "markdown",
            ),
            options: { shell: true, stdio: "inherit", reject: false },
          },
        );
      });

      it("writes initialContentStr into the temp file", async () => {
        await openWithPager({
          initialContentStr: "string content",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          "string content\n\n",
        );
      });

      it("trims trailing newlines before appending exactly two", async () => {
        await openWithPager({
          initialContentStr: "content\n\n\n\n",
          contentType: "markdown",
          anchor: "start",
        });
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          "content\n\n",
        );
      });

      it("deletes the temp file after the pager exits", async () => {
        await openWithPager({
          initialContentStr: "content",
          contentType: "markdown",
          anchor: "start",
        });
        assert.deepStrictEqual(unlinked, ["/tmp/lasso-test-uuid.txt"]);
      });

      it("prints an error and deletes the temp file when the pager fails to spawn", async () => {
        const pagerError = new Error("pager unavailable");
        const pager = mockPagerSpawn({ spawnError: pagerError });
        const getWrites = mockStdoutWrites();

        await openWithPager({
          initialContentStr: "content",
          contentType: "markdown",
          anchor: "start",
        });

        assert.deepStrictEqual(getWrites(), [
          `${RED}‼ Error while spawning the pager: pager unavailable${RESET}\n`,
        ]);
        assert.deepStrictEqual(pager.unlinked, ["/tmp/lasso-test-uuid.txt"]);
      });

      it("prints nothing when the pager exits non-zero", async () => {
        const pager = mockPagerSpawn({ exitCode: 1 });
        const getWrites = mockStdoutWrites();

        await openWithPager({
          initialContentStr: "content",
          contentType: "markdown",
          anchor: "start",
        });

        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(pager.unlinked, ["/tmp/lasso-test-uuid.txt"]);
      });

      it("does not spawn a pager when the temp file cannot be created", async () => {
        mock.method(fsDeps, "writeFile", () =>
          Promise.reject(new Error("write failed")),
        );
        const writes = mockStdoutWrites();

        await openWithPager({
          initialContentStr: "content",
          contentType: "markdown",
          anchor: "start",
        });

        assert.deepStrictEqual(spawned, []);
        assert.deepStrictEqual(writes(), [
          `${RED}‼ Failed to write to a temp file. Error: write failed${RESET}\n`,
        ]);
      });
    });

    describe("cancels the pending ding", () => {
      it("cancels the pending ding before the pager is spawned and does not re-arm it on close", async () => {
        actions.config.setDingOnIdle(true);
        const timeouts = mockSetTimeout();
        const getWrites = mockStdoutWrites();
        const isClearedAtSpawn: boolean[] = [];
        mockPagerSpawn({
          onSpawn: () => {
            isClearedAtSpawn.push(timeouts.every(({ isCleared }) => isCleared));
          },
        });
        armDing();

        await openWithPager({
          initialContentStr: "content",
          contentType: "markdown",
          anchor: "start",
        });
        await fireTimeout(timeouts[0]);

        assert.deepStrictEqual(
          {
            isClearedAtSpawn,
            timeoutCount: timeouts.length,
            writes: getWrites(),
          },
          { isClearedAtSpawn: [true], timeoutCount: 1, writes: [] },
        );
      });
    });
  });
});

describe("isPrintableCharacter", () => {
  const cases: [string, string | undefined, Key, boolean][] = [
    ["accepts ASCII space", " ", { name: "space" }, true],
    ["accepts printable ASCII", "~", { name: "~" }, true],
    ["rejects ASCII controls", "\u001f", { name: "x" }, false],
    ["rejects DEL", "\u007f", { name: "delete" }, false],
    ["rejects the start of C1 controls", "\u0080", { name: "unknown" }, false],
    ["rejects the end of C1 controls", "\u009f", { name: "unknown" }, false],
    [
      "accepts the first code point after C1 controls",
      "\u00a0",
      { name: "unknown" },
      true,
    ],
    ["accepts non-ASCII text", "é", { name: "é" }, true],
    ["accepts supplementary Unicode characters", "💡", { name: "💡" }, true],
    ["rejects tab", "\t", { name: "tab" }, false],
    ["rejects return", "\r", { name: "return" }, false],
    ["rejects a missing character", undefined, { name: "a" }, false],
    ["rejects an empty character", "", { name: "a" }, false],
    ["rejects Ctrl-modified characters", "a", { name: "a", ctrl: true }, false],
    ["rejects Meta-modified characters", "a", { name: "a", meta: true }, false],
    [
      "accepts Shift-modified characters",
      "A",
      { name: "a", shift: true },
      true,
    ],
  ];

  for (const [name, char, key, expected] of cases) {
    it(name, () => {
      assert.strictEqual(isPrintableCharacter(char, key), expected);
    });
  }
});

function mockTtyInput() {
  let isPaused = false;
  const buffered: { char: string; key: Key }[] = [];
  mock.method(processDeps.stdin, "pause", () => {
    isPaused = true;
  });
  mock.method(processDeps.stdin, "resume", () => {
    isPaused = false;
    for (const { char, key } of buffered.splice(0)) {
      process.nextTick(() => stdin.emit("keypress", char, key));
    }
  });
  return (char: string, key: Key = { name: char }) => {
    if (isPaused) {
      buffered.push({ char, key });
      return;
    }
    stdin.emit("keypress", char, key);
  };
}

describe("startup editor", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("clears typed readline input after saving editor content", async () => {
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
    actions.terminal.setIsInitializing(true);
    const harness = setupKeypressTests();
    actions.abortControllers.setQuestion(null);

    try {
      mockEditorSpawn(() => {
        testFs.writeFile("/tmp/lasso-test-uuid.txt", "saved draft");
      });

      harness.emitKey({ name: "h", ctrl: false });
      await harness.flush();

      assert.deepStrictEqual(
        {
          editorInputValue: getState().terminal.editorInputValue,
          readlineWrites: harness.writes,
          stdout: getWrites().map(String),
        },
        {
          editorInputValue: "saved draft",
          readlineWrites: [{ chunk: null, key: { ctrl: true, name: "u" } }],
          stdout: ["\r| Initializing… (type to queue a message)"],
        },
      );
    } finally {
      harness.cleanup();
    }
  });

  it("drops a char typed while the editor is open", async () => {
    actions.terminal.setIsInitializing(true);
    actions.abortControllers.setQuestion(null);
    const harness = setupKeypressTests();
    const typeChar = mockTtyInput();
    const { spawned } = mockEditorSpawn(() => {
      testFs.writeFile("/tmp/lasso-test-uuid.txt", "saved draft");
    });

    try {
      typeChar("a");
      typeChar("b");
      await harness.flush();
      await harness.flush();

      assert.deepStrictEqual(spawned, ["vi '/tmp/lasso-test-uuid.txt'"]);
    } finally {
      harness.cleanup();
    }
  });
});

describe("input commands", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  let getWrites: () => string[];

  beforeEach(() => {
    setupTestContext();
    getWrites = mockStdoutWrites();
  });

  describe("initSigInt", () => {
    it("aborts interruption with editor content", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      const controller = new AbortController();
      actions.abortControllers.setInterruptWithEditorContent(controller);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(controller.signal.aborted, true);
    });

    it("aborts the transcription", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      const controller = new AbortController();
      actions.abortControllers.setTranscription(controller);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(controller.signal.aborted, true);
    });

    it("aborts the recording process and its stop question", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      const controller = new AbortController();
      actions.abortControllers.setRecordProcess(controller);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(controller.signal.aborted, true);
    });

    it("aborts API stream", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      const controller = new AbortController();
      actions.abortControllers.setApiStream(controller);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(controller.signal.aborted, true);
    });

    it("aborts the recording process instead of the API stream when both are set", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      const streamController = new AbortController();
      actions.abortControllers.setApiStream(streamController);
      const recordController = new AbortController();
      actions.abortControllers.setRecordProcess(recordController);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(recordController.signal.aborted, true);
      assert.equal(streamController.signal.aborted, false);
    });

    it("clears readline input for an active question", () => {
      let sigint: (() => void) | undefined;
      let writeCount = 0;
      const rl = makeFakeRl({
        line: "input",
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
        write: () => {
          writeCount += 1;
        },
      });
      actions.terminal.setRl(rl);
      const controller = new AbortController();
      actions.abortControllers.setQuestion(controller);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(writeCount, 2);
      assert.equal(controller.signal.aborted, false);
    });

    it("aborts an active question when readline input is empty", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      const controller = new AbortController();
      actions.abortControllers.setQuestion(controller);

      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.equal(controller.signal.aborted, true);
    });

    it("does nothing when no controller is active", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);

      initSigInt(rl);
      assert(sigint !== undefined);
      assert.doesNotThrow(sigint);
    });

    it("rejects simultaneous API and editor interruption controllers", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      actions.abortControllers.setApiStream(new AbortController());
      actions.abortControllers.setInterruptWithEditorContent(
        new AbortController(),
      );

      initSigInt(rl);
      assert(sigint !== undefined);
      assert.throws(sigint);
    });

    it("rejects simultaneous API and question controllers", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      actions.abortControllers.setApiStream(new AbortController());
      actions.abortControllers.setQuestion(new AbortController());

      initSigInt(rl);
      assert(sigint !== undefined);
      assert.throws(sigint);
    });

    it("rejects simultaneous question and editor interruption controllers", () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      actions.terminal.setRl(rl);
      actions.abortControllers.setQuestion(new AbortController());
      actions.abortControllers.setInterruptWithEditorContent(
        new AbortController(),
      );

      initSigInt(rl);
      assert(sigint !== undefined);
      assert.throws(sigint);
    });
  });

  describe("initStdin", () => {
    let emitKey: (char: string | undefined, key: Key) => void;

    beforeEach(() => {
      initStdin();
      emitKey = (char, key) => {
        stdin.emit("keypress", char, key);
      };
    });

    afterEach(() => {
      stdin.removeAllListeners();
      stdin.pause();
      stdin.destroy();
    });

    it("exits with code 130 on ctrl c while initializing", async () => {
      const exitMock = mock.method(process, "exit", () => undefined);
      actions.terminal.setIsInitializing(true);
      emitKey("c", { name: "c", ctrl: true });
      await waitUntil(() => exitMock.mock.calls.length === 1);
      assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [130]);
    });
  });

  describe("padScreenToBottom", () => {
    beforeEach(() => {
      setupTestContext();
    });

    it("writes one newline per row", () => {
      const getWrites = mockStdoutWrites();

      padScreenToBottom();

      assert.deepStrictEqual(getWrites(), [
        "\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n",
      ]);
    });

    it("writes nothing when stdout is not a tty", () => {
      mock.method(processDeps.stdout, "isTTY", () => false);
      const getWrites = mockStdoutWrites();

      padScreenToBottom();

      assert.deepStrictEqual(getWrites(), []);
    });

    it("writes nothing when the terminal reports no rows", () => {
      mock.method(processDeps.stdout, "getRows", () => undefined);
      const getWrites = mockStdoutWrites();

      padScreenToBottom();

      assert.deepStrictEqual(getWrites(), []);
    });
  });

  describe("initSigTstp", () => {
    beforeEach(() => {
      setupTestContext();
    });

    it("suspends on the readline signal and redraws the prompt on resume", () => {
      const {
        flushNextTick,
        killedSignals,
        promptArgs,
        rawModeArgs,
        resume,
        rl,
        suspend,
        waitedSignals,
      } = setupSuspendTests();
      actions.terminal.setRl(rl);
      actions.abortControllers.setQuestion(new AbortController());

      initSigTstp(rl);
      suspend();

      assert.deepStrictEqual(rawModeArgs, [false]);
      assert.deepStrictEqual(killedSignals, [{ pid: 0, signal: "SIGTSTP" }]);
      assert.deepStrictEqual(waitedSignals, ["SIGCONT"]);

      flushNextTick();
      resume();

      assert.deepStrictEqual(rawModeArgs, [false, true]);
      assert.deepStrictEqual(promptArgs, [true]);
      assert.strictEqual(getState().terminal.stdoutTail, "> ");
    });

    it("sends one signal for a repeated suspend", () => {
      const { killedSignals, rl, suspend, flushNextTick } = setupSuspendTests();
      actions.terminal.setRl(rl);

      initSigTstp(rl);
      suspend();
      suspend();

      assert.deepStrictEqual(killedSignals, [{ pid: 0, signal: "SIGTSTP" }]);
      flushNextTick();
    });

    it("suspends before readline exists", () => {
      const { flushNextTick, killedSignals, promptArgs, rawModeArgs, resume } =
        setupSuspendTests();

      initStdin();
      stdin.emit("keypress", "\u001a", { name: "z", ctrl: true });

      assert.deepStrictEqual(rawModeArgs, [false]);
      assert.deepStrictEqual(killedSignals, [{ pid: 0, signal: "SIGTSTP" }]);

      resume();

      assert.deepStrictEqual(rawModeArgs, [false, true]);
      assert.deepStrictEqual(promptArgs, []);
      flushNextTick();
      stdin.removeAllListeners("keypress");
    });
  });

  describe("spawnAndReadEditorContent", () => {
    let spawned: string[];
    let spawnOptions: unknown[];

    beforeEach(() => {
      actions.terminal.setRl(makeFakeRl({ line: "" }));
      const editor = mockEditorSpawn();
      spawned = editor.spawned;
      spawnOptions = editor.spawnOptions;
    });

    it("spawns the editor with shell and inherit stdio", async () => {
      await spawnAndReadEditorContent();
      assert.deepStrictEqual(
        { command: spawned[0], options: spawnOptions[0] },
        {
          command: "vi '/tmp/lasso-test-uuid.txt'",
          options: { shell: true, stdio: "inherit", reject: false },
        },
      );
    });

    it("cancels the pending ding when the editor opens", async () => {
      actions.config.setDingOnIdle(true);
      const timeouts = mockSetTimeout();
      const getWrites = mockStdoutWrites();
      armDing();

      await spawnAndReadEditorContent();
      await fireTimeout(timeouts[0]);

      assert.deepStrictEqual(
        { isCleared: timeouts[0]?.isCleared, writes: getWrites() },
        { isCleared: true, writes: [] },
      );
    });

    describe("with a pane id in state", () => {
      beforeEach(() => {
        actions.terminal.setEditorPaneId("%4");
        testProcessEnv._set("TMUX_PANE", "%3");
        testProcessEnv._set("EDITOR", "nvim");
      });

      it("runs the resolved editor command in the pane and reads the temp file back", async () => {
        const calls = mockEditorInPane(["edited"]);

        const result = await spawnAndReadEditorContent();

        assert.strictEqual(result, "edited\n");
        assert.deepStrictEqual(calls, [
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap 'tmux wait-for -S lasso-editor-4-1' HUP; nvim '/tmp/lasso-test-uuid.txt'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-t", "%4"],
          ["wait-for", "lasso-editor-4-1"],
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-t", "%3"],
        ]);
        assert.deepStrictEqual(spawned, []);
      });

      it("returns null and restores the pane when the editor changes nothing", async () => {
        const calls = mockEditorInPane([null]);

        const result = await spawnAndReadEditorContent();

        assert.strictEqual(result, null);
        assert.deepStrictEqual(calls, [
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap 'tmux wait-for -S lasso-editor-4-1' HUP; nvim '/tmp/lasso-test-uuid.txt'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-t", "%4"],
          ["wait-for", "lasso-editor-4-1"],
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-t", "%3"],
        ]);
      });

      it("falls back to the full-screen editor when the pane rejects", async () => {
        const getWrites = mockStdoutWrites();
        const editor = mockEditorSpawn(() => {
          void testFs.writeFile("/tmp/lasso-test-uuid.txt", "edited");
        });
        mockTmuxCalls([{ error: new Error("pane is dead") }]);

        const result = await spawnAndReadEditorContent();

        assert.deepStrictEqual(
          {
            result,
            editorPaneId: getState().terminal.editorPaneId,
            writes: getWrites(),
            spawned: editor.spawned,
          },
          {
            result: "edited\n",
            editorPaneId: null,
            writes: [
              `${YELLOW}▲ The editor pane is gone, so the editor will cover the screen${RESET}\n`,
            ],
            spawned: ["nvim '/tmp/lasso-test-uuid.txt'"],
          },
        );
      });

      it("prints the editor error when the full-screen editor fails after the fallback", async () => {
        const getWrites = mockStdoutWrites();
        mockEditorSpawn(() => fakeExecaError({ message: "spawn failed" }));
        mockTmuxCalls([{ error: new Error("pane is dead") }]);

        const result = await spawnAndReadEditorContent();

        assert.deepStrictEqual(
          {
            result,
            editorPaneId: getState().terminal.editorPaneId,
            writes: getWrites(),
          },
          {
            result: null,
            editorPaneId: null,
            writes: [
              `${YELLOW}▲ The editor pane is gone, so the editor will cover the screen${RESET}\n`,
              `${RED}‼ Error while spawning the editor: spawn failed${RESET}\n`,
            ],
          },
        );
      });

      it("warns nothing on the next open after the fallback", async () => {
        mockEditorSpawn();
        mockTmuxCalls([{ error: new Error("pane is dead") }]);
        await spawnAndReadEditorContent();

        const getWrites = mockStdoutWrites();
        const calls = mockTmuxCalls([]);
        await spawnAndReadEditorContent();

        assert.deepStrictEqual(
          { calls, writes: getWrites() },
          {
            calls: [],
            writes: [],
          },
        );
      });

      it("runs no tmux command for a /new with a live pane", () => {
        const calls = mockTmuxCalls([]);

        newCommand();

        assert.deepStrictEqual(calls, []);
        assert.strictEqual(getState().terminal.editorPaneId, "%4");
      });

      it("returns null and clears the draft when the editor empties the file", async () => {
        actions.terminal.setEditorInputValue("prefill");
        mockEditorInPane([""]);

        const result = await spawnAndReadEditorContent();

        assert.strictEqual(result, null);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });
    });

    it("takes the full-screen path with no tmux command when no pane id is stored", async () => {
      const calls = mockTmuxCalls([]);

      await spawnAndReadEditorContent();

      assert.deepStrictEqual(calls, []);
      assert.deepStrictEqual(spawned, ["vi '/tmp/lasso-test-uuid.txt'"]);
    });

    it("reads the temp file back when the editor exits non-zero", async () => {
      mockEditorSpawn(() => {
        testFs.writeFile("/tmp/lasso-test-uuid.txt", "edited");
        return { failed: true, exitCode: 1 };
      });

      const result = await spawnAndReadEditorContent();

      assert.strictEqual(result, "edited\n");
    });

    it("returns null and prints an error when the editor process errors", async () => {
      mockEditorSpawn(() => fakeExecaError({ message: "spawn failed" }));
      const getWrites = mockStdoutWrites();

      const result = await spawnAndReadEditorContent();

      assert.strictEqual(result, null);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.equal(
        getWrites()[0],
        `${RED}‼ Error while spawning the editor: spawn failed${RESET}\n`,
      );
    });

    describe("returns null on file failures", () => {
      it("returns null when writeFile fails", async () => {
        mock.method(fsDeps, "writeFile", () =>
          Promise.reject(new Error("write failed")),
        );
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, null);
      });

      it("prints an error when writing editor content fails", async () => {
        mock.method(fsDeps, "writeFile", () =>
          Promise.reject(new Error("write failed")),
        );
        const getWrites = mockStdoutWrites();

        const result = await spawnAndReadEditorContent();

        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${RED}‼ Failed to write to temp file. Error: write failed${RESET}\n`,
        ]);
      });

      it("returns null and cleans up when readFile fails", async () => {
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "modified");
        });
        mock.method(fsDeps, "readFile", () =>
          Promise.reject(new Error("read failed")),
        );
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.has("/tmp/lasso-test-uuid.txt"),
          false,
        );
      });
    });

    describe("processes the editor result", () => {
      it("returns null when editor returns empty content", async () => {
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "");
        });
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, null);
      });

      it("clears the editor input value and returns null when the editor result is whitespace only", async () => {
        actions.terminal.setEditorInputValue("prefill");
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "   \n\t");
        });
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, null);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("returns null without state changes when the editor result is whitespace only and there was no prefill", async () => {
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "   ");
        });
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, null);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("returns normalized content", async () => {
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "  hello  ");
        });
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, "  hello\n");
        assert.strictEqual(getState().terminal.editorInputValue, "  hello  ");
      });

      it("returns normalized content when editor saves unchanged content", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "hello" }));
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "hello");
        });
        const result = await spawnAndReadEditorContent();
        assert.strictEqual(result, "hello\n");
      });
    });

    describe("selects the editor", () => {
      it("uses the editor path stored in state", async () => {
        actions.terminal.setTempFilePaths({
          editor: "/tmp/editor-state.txt",
          recorder: "/tmp/recorder-state.wav",
          pager: "/tmp/pager-state.txt",
        });

        await spawnAndReadEditorContent();

        assert.strictEqual(spawned[0], "vi '/tmp/editor-state.txt'");
      });

      it("uses LASSO_EDIT env var with __FILE__ when available", async () => {
        testProcessEnv._set("LASSO_EDIT", "nano __FILE__");
        await spawnAndReadEditorContent();
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("falls back to EDITOR env var when LASSO_EDIT is not set", async () => {
        testProcessEnv._set("EDITOR", "vim");
        await spawnAndReadEditorContent();
        assert.strictEqual(spawned[0], "vim '/tmp/lasso-test-uuid.txt'");
      });

      it("uses EDITOR env var with __FILE__ when LASSO_EDIT is not set", async () => {
        testProcessEnv._set("EDITOR", "nano __FILE__");
        await spawnAndReadEditorContent();
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("falls back to vi when no editor env vars are set", async () => {
        await spawnAndReadEditorContent();
        assert.strictEqual(spawned[0], "vi '/tmp/lasso-test-uuid.txt'");
      });

      it("falls back to vi when EDITOR is whitespace-only", async () => {
        testProcessEnv._set("EDITOR", "   ");
        await spawnAndReadEditorContent();
        assert.strictEqual(spawned[0], "vi '/tmp/lasso-test-uuid.txt'");
      });
    });

    describe("appends clipboard content", () => {
      it("includes clipboard content when includeClipboardSuffix is true", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "hello " }));
        mockClipboardPaste("world");
        mockEditorSpawn(() => {
          testFs.writeFile(
            "/tmp/lasso-test-uuid.txt",
            "  hello world modified  \n",
          );
        });
        const result = await spawnAndReadEditorContent({
          includeClipboardSuffix: true,
        });
        assert.strictEqual(result, "  hello world modified\n");
      });

      it("preserves clipboard newlines in the initial editor content", async () => {
        mockClipboardPaste(`first

second
`);
        let initialEditorContent = "";
        mockEditorSpawn(() => {
          initialEditorContent =
            testFs._files.get("/tmp/lasso-test-uuid.txt") ?? "";
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "edited");
        });
        await spawnAndReadEditorContent({ includeClipboardSuffix: true });
        assert.equal(
          initialEditorContent,
          `first

second
`,
        );
      });

      it("returns content when includeClipboardSuffix is true and editor saves unchanged content", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "query" }));
        mockClipboardPaste("clip");
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "queryclip");
        });
        const result = await spawnAndReadEditorContent({
          includeClipboardSuffix: true,
        });
        assert.strictEqual(result, "queryclip\n");
      });

      it("returns null when includeClipboardSuffix is true and editor is closed without saving", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "query" }));
        mockClipboardPaste("clip");
        mockEditorSpawn();
        const result = await spawnAndReadEditorContent({
          includeClipboardSuffix: true,
        });
        assert.strictEqual(result, null);
      });

      it("uses pbpaste on darwin when LASSO_CLIPBOARD_PASTE is not set", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "query" }));
        mock.method(os, "platform", () => "darwin");
        const commands: string[] = [];
        mockExecaCalls([{ stdout: "clip" }], commands);
        mockEditorSpawn();
        const result = await spawnAndReadEditorContent({
          includeClipboardSuffix: true,
        });
        assert.strictEqual(result, null);
        assert.strictEqual(commands[0], "pbpaste");
      });

      it("includes a clipboard error marker in the editor content when the paste command fails", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "hello " }));
        mockClipboardPasteFailure(new Error("boom"));
        let initialEditorContent = "";
        mockEditorSpawn(() => {
          initialEditorContent =
            testFs._files.get("/tmp/lasso-test-uuid.txt") ?? "";
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "final");
        });
        const result = await spawnAndReadEditorContent({
          includeClipboardSuffix: true,
        });
        assert.strictEqual(result, "final\n");
        assert.strictEqual(
          initialEditorContent,
          "hello [Error executing xclip -selection clipboard -o: boom]",
        );
      });
    });
  });

  describe("shouldResolveSlashCommand", () => {
    describe("returns false", () => {
      it("returns false for null", () => {
        assert.strictEqual(
          shouldResolveSlashCommand(null, { forceKnownCommand: false }),
          false,
        );
      });

      it("returns false for an empty string", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("", { forceKnownCommand: false }),
          false,
        );
      });

      it("returns false for plain text", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("hello there", {
            forceKnownCommand: false,
          }),
          false,
        );
      });

      it("returns false for multi-line input", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/cwd\n/pwd", { forceKnownCommand: false }),
          false,
        );
      });
    });

    describe("returns true", () => {
      it("returns true for a bare slash command", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/cwd", { forceKnownCommand: false }),
          true,
        );
      });

      it("returns true for a slash command with args", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/cwd /some/path", {
            forceKnownCommand: false,
          }),
          true,
        );
      });

      it("returns true for a slash command with surrounding whitespace", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("  /cwd  ", { forceKnownCommand: false }),
          true,
        );
      });
    });

    describe("forceKnownCommand", () => {
      it("returns false for /model because it is not a builtin slash command", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/model", { forceKnownCommand: true }),
          false,
        );
      });

      it("returns true for a builtin slash command when forceKnownCommand is set", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/new", { forceKnownCommand: true }),
          true,
        );
      });

      it("returns true for a builtin slash command with args when forceKnownCommand is set", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/new arg", {
            forceKnownCommand: true,
          }),
          true,
        );
      });

      it("returns true for a registered custom slash command when forceKnownCommand is set", () => {
        actions.content.setSlashCommands([
          {
            name: "cwd",
            filePath: "/test/.lasso/commands/cwd.md",
            content: "cwd",
          },
        ]);
        assert.strictEqual(
          shouldResolveSlashCommand("/cwd", { forceKnownCommand: true }),
          true,
        );
      });

      it("returns true for a registered custom slash command with args when forceKnownCommand is set", () => {
        actions.content.setSlashCommands([
          {
            name: "cwd",
            filePath: "/test/.lasso/commands/cwd.md",
            content: "cwd",
          },
        ]);
        assert.strictEqual(
          shouldResolveSlashCommand("/cwd /some/path", {
            forceKnownCommand: true,
          }),
          true,
        );
      });

      it("returns true for a registered skill when forceKnownCommand is set", () => {
        actions.content.setSkills([
          {
            name: "analyze",
            description: "Analyze a task",
            dir: "/skills/analyze",
            content: "Analyze carefully.",
            source: "local",
          },
        ]);
        assert.strictEqual(
          shouldResolveSlashCommand("/analyze", { forceKnownCommand: true }),
          true,
        );
      });

      it("returns true for a registered skill with model invocation disabled", () => {
        actions.content.setSkills([
          {
            name: "analyze",
            description: "Analyze a task",
            dir: "/skills/analyze",
            content: "Analyze carefully.",
            disableModelInvocation: true,
            source: "local",
          },
        ]);
        assert.strictEqual(
          shouldResolveSlashCommand("/analyze", { forceKnownCommand: true }),
          true,
        );
      });

      it("returns true for a registered skill with args when forceKnownCommand is set", () => {
        actions.content.setSkills([
          {
            name: "analyze",
            description: "Analyze a task",
            dir: "/skills/analyze",
            content: "Analyze carefully.",
            source: "local",
          },
        ]);
        assert.strictEqual(
          shouldResolveSlashCommand("/analyze some task", {
            forceKnownCommand: true,
          }),
          true,
        );
      });

      it("returns false for context file skills when forceKnownCommand is set", () => {
        actions.content.setSkills([
          {
            name: "__lasso-context-for-project",
            description: "Context relevant for project",
            dir: "/project",
            content: "Project context",
            source: "local",
          },
        ]);
        assert.strictEqual(
          shouldResolveSlashCommand("/__lasso-context-for-project", {
            forceKnownCommand: true,
          }),
          false,
        );
      });

      it("returns false for an unknown slash command when forceKnownCommand is set", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/unknowncmd", { forceKnownCommand: true }),
          false,
        );
      });

      it("returns false for a non-command path when forceKnownCommand is set", () => {
        assert.strictEqual(
          shouldResolveSlashCommand("/tmp/foo", { forceKnownCommand: true }),
          false,
        );
      });
    });
  });

  describe("newCommand", () => {
    beforeEach(() => {
      actions.terminal.resetStdout();
    });

    it("starts a new session and seeds the token estimate", () => {
      actions.conversation.setMessages([{ role: "user", content: "hello" }]);
      actions.conversation.setSummaries([
        { compacted: "summary", compactedAt: 3, tokens: 5 },
      ]);
      actions.content.setContextStr("abc");
      actions.usage.setModelUsageForSession({
        "main-model": [
          {
            date: 1_000,
            inputTokens: 10,
            outputTokens: 20,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        ],
      });

      newCommand();

      assert.deepStrictEqual(getState().conversation.summaries, []);
      assert.deepStrictEqual(getState().conversation.messages, []);
      assert.deepStrictEqual(getState().usage.requestInputTokens, {
        value: 7090,
        stale: true,
        charLength: 21273,
      });
      assert.deepStrictEqual(getState().usage.modelUsageForSession, {});
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Started a new session: ${RESET}`,
        `${GREY}test-uuid${RESET}\n`,
      ]);
    });

    it("prints no fork hint for the session it leaves", () => {
      mockSessionIds(["test-uuid", "new-session-id"]);
      replaceSessionHistory({
        sessionId: "test-uuid",
        startedAt: 0,
        messages: [{ role: "user", content: "hello" }],
        summaries: [],
        transcript: [],
      });

      newCommand();

      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Started a new session: ${RESET}`,
        `${GREY}new-session-id${RESET}\n`,
      ]);
    });

    it("reports no chat history after the switch", async () => {
      const getWrites = mockStdoutWrites();

      newCommand();
      await resolveSlashCommand("/history");

      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Started a new session: ${RESET}`,
        `${GREY}test-uuid${RESET}\n`,
        `${YELLOW}▲ No chat history${RESET}\n`,
        "\n",
      ]);
    });

    it("no longer resolves /clear as a command", () => {
      assert.strictEqual(
        shouldResolveSlashCommand("/clear", { forceKnownCommand: true }),
        false,
      );
    });
  });

  describe("printTokens", () => {
    beforeEach(() => {
      actions.terminal.resetStdout();
      actions.content.setContextStr("123456789");
      actions.content.setContextEntries([
        {
          filePath: "/test-cwd/AGENTS.md",
          content: "123456789",
          source: "cwd",
        },
      ]);
      actions.content.setAvailableSkillsStr("1234");
      actions.content.setSkills([
        {
          name: "test-skill",
          description: "123",
          dir: "/skills/test-skill",
          content: "",
          source: "local",
        },
      ]);
      actions.conversation.setMessages([{ role: "user", content: "hello" }]);
    });

    it("prints the total and each area with its approx count when the cache is stale", () => {
      actions.usage.setRequestInputTokensStale(true);
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 7,097 (5.55% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 3
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,431
- Skill descriptions: 1
  - Skills (local): 1
`,
        "\n",
      ]);
    });

    it("prints calibrated area estimates when the cache is clean", () => {
      actions.usage.setRequestInputTokens(1500);
      actions.usage.setRequestInputTokensCharLength(
        getRequestInputCharLength(),
      );
      actions.usage.setRequestInputTokensStale(false);
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 1,497 (1.172% of context window)${RESET}\n`,
        `- Chat messages: 2
- Context files: 0
- Harness and MCP tools: 1,193
  - Harness: 1,193
- Base system prompt: 302
- Skill descriptions: 0
`,
        "\n",
      ]);
    });

    it("prints each context origin in order", () => {
      actions.content.setContextEntries([
        { filePath: "/test-cwd/AGENTS.md", content: "123456", source: "cwd" },
        {
          filePath: "/fake-home/.config/lasso/context/AGENTS.md",
          content: "123",
          source: "global",
        },
        {
          filePath: "/test-cwd/docs/AGENTS.md",
          content: "123456789",
          source: "glob",
        },
      ]);
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 7,100 (5.55% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 6
  - AGENTS.md (cwd): 2
  - Global AGENTS.md: 1
  - Context globs: 3
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,431
- Skill descriptions: 1
  - Skills (local): 1
`,
        "\n",
      ]);
    });

    it("prints each skill origin in order and hides disabled and empty origins", () => {
      setTokenBreakdownSkills();
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 7,100 (5.55% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 3
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,431
- Skill descriptions: 4
  - Skills (local): 1
  - Skills (global): 2
  - Agent context files: 1
`,
        "\n",
      ]);
    });

    it("prints MCP server origins under Harness in configured order", () => {
      setTokenBreakdownMcps();
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 7,115 (5.566% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 3
- Harness and MCP tools: 5,672
  - Harness: 5,651
  - MCP second: 11
  - MCP first: 10
- Base system prompt: 1,428
- Skill descriptions: 1
  - Skills (local): 1
`,
        "\n",
      ]);
    });

    it("hides MCP origins with no tokens", () => {
      actions.config.setMcps({ empty: { type: "stdio", command: "empty" } });
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 7,097 (5.55% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 3
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,431
- Skill descriptions: 1
  - Skills (local): 1
`,
        "\n",
      ]);
    });

    it("counts a read-only session's tools under Harness", () => {
      actions.terminal.setIsReadOnly(true);
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 2,369 (1.855% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 3
- Harness and MCP tools: 923
  - Harness: 923
- Base system prompt: 1,431
- Skill descriptions: 1
  - Skills (local): 1
`,
        "\n",
      ]);
    });

    it("includes the context window usage when configured", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      printTokens();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Token count: 7,097 (71.04% of context window)${RESET}\n`,
        `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 3
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,431
- Skill descriptions: 1
  - Skills (local): 1
`,
        "\n",
      ]);
    });
  });

  describe("fork", () => {
    beforeEach(() => {
      actions.terminal.resetStdout();
    });

    it("prints a usage error when no session is named", () => {
      const result = fork("");

      assert.strictEqual(result, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Usage: /fork [session id or index]${RESET}\n`,
      ]);
    });

    it("prints a usage error when too many parts are provided", () => {
      const result = fork("saved-session extra");

      assert.strictEqual(result, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Usage: /fork [session id or index]${RESET}\n`,
      ]);
    });

    it("prints an error when no session is saved", () => {
      const result = fork("saved-session");

      assert.strictEqual(result, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ No conversation found with session id or index: saved-session${RESET}\n`,
        "\n",
      ]);
    });

    it("forks the session with the matching id", () => {
      mockSessionId("forked-session");
      actions.conversation.setMessages([{ role: "user", content: "old" }]);
      addSavedSession("saved-session", 1234567890000, {
        messages: [{ role: "user", content: "hello" }],
        summaries: [],
        transcript: [
          { timestamp: 0, role: "user", message: "transcript content" },
        ],
      });

      const result = fork("saved-session");

      assert.strictEqual(result, true);
      assert.strictEqual(getState().session.sessionId, "forked-session");
      assert.deepStrictEqual(getState().conversation.summaries, []);
      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "user", content: "hello" },
      ]);
      assert.deepStrictEqual(getState().conversation.transcript, [
        { timestamp: 0, role: "user", message: "transcript content" },
      ]);
      assert.deepStrictEqual(getState().usage.requestInputTokens, {
        value: 0,
        stale: true,
        charLength: 0,
      });
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Forked session: ${RESET}`,
        `${GREY}forked-session, left test-uuid${RESET}\n`,
      ]);
    });

    it("forks the session at the requested index", () => {
      mockSessionId("forked-session");
      addSavedSession("older-session", 1234567890000, {
        messages: [{ role: "user", content: "older" }],
        summaries: [],
        transcript: [],
      });
      addSavedSession("newer-session", 1234567899999, {
        messages: [{ role: "user", content: "newer" }],
        summaries: [],
        transcript: [],
      });

      const result = fork("0");

      assert.strictEqual(result, true);
      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "user", content: "newer" },
      ]);
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Forked session: ${RESET}`,
        `${GREY}forked-session, left test-uuid${RESET}\n`,
      ]);
    });

    it("forks from the cached list even when a newer session is saved later", () => {
      mockSessionId("forked-session");
      addSavedSession("cached-session", 1234567890000, {
        messages: [{ role: "user", content: "cached session" }],
        summaries: [],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionId: "later-session",
        startedAt: 1234567899999,
        messages: [{ role: "user", content: "new session" }],
        transcript: [],
      });

      const result = fork("0");

      assert.strictEqual(result, true);
      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "user", content: "cached session" },
      ]);
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Forked session: ${RESET}`,
        `${GREY}forked-session, left test-uuid${RESET}\n`,
      ]);
    });

    it("forks the session a fork just created", () => {
      mockSessionId("first-fork");
      addSavedSession("saved-session", 1234567890000, {
        messages: [{ role: "user", content: "hello" }],
        summaries: [],
        transcript: [],
      });

      const first = fork("saved-session");
      mockSessionId("second-fork");
      const second = fork("first-fork");

      assert.strictEqual(first, true);
      assert.strictEqual(second, true);
      assert.strictEqual(getState().session.sessionId, "second-fork");
      assert.deepStrictEqual(loadSessionHistory("second-fork"), {
        messages: [{ role: "user", content: "hello" }],
        summaries: [],
        transcript: [],
      });
      assert.deepStrictEqual(getState().session.savedSessions, [
        { sessionId: "saved-session", startedAt: 1234567890000 },
        { sessionId: "first-fork", startedAt: 0 },
        { sessionId: "second-fork", startedAt: 0 },
      ]);
    });

    it("rejects a start date where a session id or index belongs", () => {
      addSavedSession("saved-session", 1234567890000, {
        messages: [{ role: "user", content: "hello" }],
        summaries: [],
        transcript: [],
      });

      const result = fork("1234567890000");

      assert.strictEqual(result, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ No conversation found with session id or index: 1234567890000${RESET}\n`,
        "\n",
      ]);
      assert.strictEqual(getState().session.sessionId, "test-uuid");
    });

    it("prints an error when the named session is not in the cached list", () => {
      addSavedSessionInfo("missing-session", 9999999999999);

      const result = fork("saved-session");

      assert.strictEqual(result, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ No conversation found with session id or index: saved-session${RESET}\n`,
        "\n",
      ]);
    });

    it("prints an error and returns false when the session has no saved rows", () => {
      addSavedSessionInfo("saved-session", 1234567890000);

      const result = fork("saved-session");

      assert.strictEqual(result, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ No conversation found with session id: saved-session${RESET}\n`,
        "\n",
      ]);
    });
  });

  describe("printSessionId", () => {
    beforeEach(() => {
      actions.terminal.resetStdout();
    });

    it("prints the session id", () => {
      printSessionId();

      assert.deepStrictEqual(getWrites(), [`${GREY}test-uuid${RESET}\n`]);
    });

    it("prints what the session was forked from", () => {
      actions.session.setForkedFromSessionId("saved-session");

      printSessionId();

      assert.deepStrictEqual(getWrites(), [
        `${GREY}test-uuid (forked from saved-session)${RESET}\n`,
      ]);
    });
  });

  describe("pageSavedSessions", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("warns without opening a pager when there are no sessions", async () => {
      const { spawned } = mockPagerSpawn();

      await pageSavedSessions();

      assert.deepStrictEqual(getWrites(), [`${YELLOW}▲ No sessions${RESET}\n`]);
      assert.deepStrictEqual(spawned, []);
    });

    it("lists session indices and up to five transcript messages", async () => {
      actions.content.setBatAvailable(true);
      const { spawned } = mockPagerSpawn();
      addSavedSession("saved-session", 1234567890000, {
        messages: [],
        summaries: [],
        transcript: [
          { timestamp: 0, role: "user", message: "first" },
          { timestamp: 1, role: "assistant", message: "second" },
          { timestamp: 2, role: "user", message: "third" },
          { timestamp: 3, role: "assistant", message: "fourth" },
          { timestamp: 4, role: "user", message: "fifth" },
          { timestamp: 5, role: "assistant", message: "sixth" },
        ],
      });

      await pageSavedSessions();

      assert.deepStrictEqual(spawned, [
        batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
      ]);
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Saved sessions

- **0**: saved-session
  - _assistant_: second
  - _user_: third
  - _assistant_: fourth
  - _user_: fifth
  - _assistant_: sixth

`,
      );
    });

    it("filters interrupted messages before limiting transcript entries", async () => {
      actions.content.setBatAvailable(true);
      mockPagerSpawn();
      addSavedSession("saved-session", 1234567890000, {
        messages: [],
        summaries: [],
        transcript: [
          { timestamp: 0, role: "user", message: "first" },
          { timestamp: 1, role: "assistant", message: "second" },
          { timestamp: 2, role: "user", message: "third" },
          { timestamp: 3, role: "assistant", message: "fourth" },
          { timestamp: 4, role: "user", message: "fifth" },
          { timestamp: 5, role: "assistant", message: "sixth" },
          { timestamp: 6, role: "user", message: interruptContent },
        ],
      });

      await pageSavedSessions();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Saved sessions

- **0**: saved-session
  - _assistant_: second
  - _user_: third
  - _assistant_: fourth
  - _user_: fifth
  - _assistant_: sixth

`,
      );
    });

    it("accounts for the role prefix when truncating transcript messages", async () => {
      actions.content.setBatAvailable(true);
      mock.method(processDeps.stdout, "getColumns", () => 20);
      mockPagerSpawn();
      addSavedSession("saved-session", 1234567890000, {
        messages: [],
        summaries: [],
        transcript: [{ timestamp: 0, role: "user", message: "1234567890" }],
      });

      await pageSavedSessions();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Saved sessions

- **0**: saved-session
  - _user_: 1234567…

`,
      );
    });

    it("pages multiple sessions newest first with fork indices", async () => {
      actions.content.setBatAvailable(true);
      const { spawned } = mockPagerSpawn();
      addSavedSession("middle-session", 1234567891000, {
        messages: [],
        summaries: [],
        transcript: [{ timestamp: 0, role: "user", message: "middle session" }],
      });
      addSavedSession("older-session", 1234567890000, {
        messages: [],
        summaries: [],
        transcript: [{ timestamp: 0, role: "user", message: "older session" }],
      });
      addSavedSession("newer-session", 1234567899999, {
        messages: [],
        summaries: [],
        transcript: [
          { timestamp: 1, role: "assistant", message: "newer session" },
        ],
      });

      await pageSavedSessions();

      assert.deepStrictEqual(spawned, [
        batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
      ]);
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Saved sessions

- **0**: newer-session
  - _assistant_: newer session

- **1**: middle-session
  - _user_: middle session

- **2**: older-session
  - _user_: older session

`,
      );
    });

    it("pages only the sessions it cached, so the indices match /fork", async () => {
      actions.content.setBatAvailable(true);
      mockPagerSpawn();
      addSavedSession("cached-session", 1234567890000, {
        messages: [],
        summaries: [],
        transcript: [{ timestamp: 0, role: "user", message: "cached" }],
      });
      insertSessionHistoryMessages({
        sessionId: "later-session",
        startedAt: 1234567899999,
        messages: [],
        transcript: [{ timestamp: 1, role: "user", message: "later" }],
      });

      await pageSavedSessions();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Saved sessions\n\n- **0**: cached-session\n  - _user_: cached\n\n`,
      );
    });

    it("pages a session that only holds an interrupt entry with no bullets", async () => {
      actions.content.setBatAvailable(true);
      mockPagerSpawn();
      addSavedSession("saved-session", 1234567890000, {
        messages: [],
        summaries: [],
        transcript: [{ timestamp: 0, role: "user", message: interruptContent }],
      });

      await pageSavedSessions();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Saved sessions\n\n- **0**: saved-session\n\n`,
      );
    });
  });

  describe("pageLiveSessions", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("warns without opening a pager when the registry is empty", async () => {
      const { spawned } = mockPagerSpawn();

      await pageLiveSessions();

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No live sessions${RESET}\n`,
      ]);
      assert.deepStrictEqual(spawned, []);
    });

    it("pages every session with its parent, marking the session being run", async () => {
      actions.content.setBatAvailable(true);
      const { spawned } = mockPagerSpawn();
      addSessionRow({
        sessionId: "parent-uuid",
        cwd: "/parent",
        startedAt: 0,
        lastAliveAt: 0,
        parentSessionId: null,
      });
      addSessionRow({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 69_500,
        parentSessionId: "parent-uuid",
      });
      mock.method(Date, "now", () => 70_000);

      await pageLiveSessions();

      assert.deepStrictEqual(spawned, [
        batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
      ]);
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Sessions

- **test-uuid** (this session)
  - _task_: none
  - _read-only_: no
  - _cwd_: /test-cwd
  - _last heartbeat_: Jan 1, 1970, 12:01:09 AM
  - _alive_: yes
  - _parent_: parent-uuid
  - _undelivered mail_: 0

- **parent-uuid**
  - _task_: none
  - _read-only_: no
  - _cwd_: /parent
  - _last heartbeat_: Jan 1, 1970, 12:00:00 AM
  - _alive_: no
  - _parent_: none
  - _undelivered mail_: 0

`,
      );
    });

    it("lists the live sessions before the unalive ones, most recently active first", async () => {
      actions.content.setBatAvailable(true);
      mockPagerSpawn();
      addSessionRow({
        sessionId: "stale-first-uuid",
        cwd: "/stale-first",
        startedAt: 0,
        lastAliveAt: 0,
        parentSessionId: null,
      });
      addSessionRow({
        sessionId: "live-second-uuid",
        cwd: "/live-second",
        startedAt: 0,
        lastAliveAt: 69_000,
        parentSessionId: null,
      });
      addSessionRow({
        sessionId: "stale-third-uuid",
        cwd: "/stale-third",
        startedAt: 0,
        lastAliveAt: 1_000,
        parentSessionId: null,
      });
      addSessionRow({
        sessionId: "live-fourth-uuid",
        cwd: "/live-fourth",
        startedAt: 0,
        lastAliveAt: 69_500,
        parentSessionId: null,
      });
      mock.method(Date, "now", () => 70_000);

      await pageLiveSessions();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Sessions

- **live-fourth-uuid**
  - _task_: none
  - _read-only_: no
  - _cwd_: /live-fourth
  - _last heartbeat_: Jan 1, 1970, 12:01:09 AM
  - _alive_: yes
  - _parent_: none
  - _undelivered mail_: 0

- **live-second-uuid**
  - _task_: none
  - _read-only_: no
  - _cwd_: /live-second
  - _last heartbeat_: Jan 1, 1970, 12:01:09 AM
  - _alive_: yes
  - _parent_: none
  - _undelivered mail_: 0

- **stale-third-uuid**
  - _task_: none
  - _read-only_: no
  - _cwd_: /stale-third
  - _last heartbeat_: Jan 1, 1970, 12:00:01 AM
  - _alive_: no
  - _parent_: none
  - _undelivered mail_: 0

- **stale-first-uuid**
  - _task_: none
  - _read-only_: no
  - _cwd_: /stale-first
  - _last heartbeat_: Jan 1, 1970, 12:00:00 AM
  - _alive_: no
  - _parent_: none
  - _undelivered mail_: 0

`,
      );
    });
  });

  describe("pageProcesses", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("warns without opening a pager when there are no background processes", async () => {
      const { spawned } = mockPagerSpawn();

      await pageProcesses();

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No background processes${RESET}\n`,
      ]);
      assert.deepStrictEqual(spawned, []);
    });

    it("pages a running command and a finished one with its exit code", async () => {
      actions.content.setBatAvailable(true);
      const { children } = mockBackgroundSpawn();
      startBackgroundProcess("npm run dev");
      startBackgroundProcess("tail -f log");
      startBackgroundProcess("sleep 1");
      assert(children[1] !== undefined);
      assert(children[2] !== undefined);
      children[1].emit("exit", 2, null);
      children[2].emit("exit", null, "SIGTERM");
      const { spawned } = mockPagerSpawn();

      await pageProcesses();

      assert.deepStrictEqual(spawned, [
        batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
      ]);
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Processes

1. \`npm run dev\`
    - _pid_: 4242
    - _kind_: command
    - _state_: running

2. \`tail -f log\`
    - _pid_: 4243
    - _kind_: command
    - _state_: exit code 2

3. \`sleep 1\`
    - _pid_: 4244
    - _kind_: command
    - _state_: exit code unknown

`,
      );
    });
  });

  describe("pageSubagents", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("warns without opening a pager when there are no subagents", async () => {
      const { spawned } = mockPagerSpawn();

      await pageSubagents();

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No subagents${RESET}\n`,
      ]);
      assert.deepStrictEqual(spawned, []);
    });

    it("pages each subagent's session and process as labelled blocks", async () => {
      actions.content.setBatAvailable(true);
      const { children } = mockBackgroundSpawn();
      addSessionRow({
        sessionId: "child-1",
        cwd: "/child-1",
        startedAt: 0,
        lastAliveAt: 716_000,
        parentSessionId: "test-uuid",
        prompt: "port the parser",
        isReadOnly: true,
        pid: 4_242,
      });
      addSessionRow({
        sessionId: "child-2",
        cwd: "/child-2",
        startedAt: 1_000,
        lastAliveAt: 713_000,
        parentSessionId: "test-uuid",
        prompt: "draft the docs",
        pid: 4_243,
      });
      addSessionRow({
        sessionId: "child-3",
        cwd: "/child-3",
        startedAt: 2_000,
        lastAliveAt: 0,
        parentSessionId: "test-uuid",
        pid: 4_244,
      });
      insertMail({
        senderSessionId: "other-session",
        recipients: ["child-1"],
        body: "hello",
        createdAt: 0,
      });
      startBackgroundProcess("node child-1.js", { kind: "subagent" });
      startBackgroundProcess("node child-2.js", { kind: "subagent" });
      assert(children[1] !== undefined);
      children[1].emit("exit", 1, null);
      mock.method(Date, "now", () => 720_000);
      const { spawned } = mockPagerSpawn();

      await pageSubagents();

      assert.deepStrictEqual(spawned, [
        batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
      ]);
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Subagents

## child-1

### Session:

- _task_: port the parser
- _read-only_: yes
- _cwd_: /child-1
- _last heartbeat_: 4 seconds ago
- _alive_: yes
- _undelivered mail_: 1

### Process:

- _pid_: 4242
- _started_: 12 minutes ago
- _running_: yes

## child-2

### Session:

- _task_: draft the docs
- _read-only_: no
- _cwd_: /child-2
- _last heartbeat_: 7 seconds ago
- _alive_: yes
- _undelivered mail_: 0

### Process:

- _pid_: 4243
- _started_: 12 minutes ago
- _running_: no
- _exit code_: 1

## child-3

### Session:

- _task_: none
- _read-only_: no
- _cwd_: /child-3
- _last heartbeat_: 12 minutes ago
- _alive_: no
- _undelivered mail_: 0

### Process:

- _process_: none

`,
      );
    });
  });

  describe("pageHistory", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints that history is empty when the transcript is empty", () => {
      pageHistory({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No chat history${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageHistory();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No chat history${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageHistory();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No chat history${RESET}\n`,
      ]);
    });

    it("opens the chat history oldest first in a pager with a heading prepended", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setTranscript([
        {
          timestamp: 1000,
          role: "user",
          message: "older content",
        },
        {
          timestamp: 60000,
          role: "assistant",
          message: "newer content",
        },
      ]);
      await pageHistory();
      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Chat history

Jan 1, 1970, 12:00:01 AM  *user*
older content

Jan 1, 1970, 12:01:00 AM  *assistant*
newer content

`,
      );
    });
  });

  describe("pageMail", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints that there is no mail when the session has none", () => {
      pageMail({ isTyped: true });

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No mail${RESET}\n`,
        "\n",
      ]);
    });

    it("opens sent and received mail oldest first in a pager", async () => {
      const { spawned } = mockPager();
      registerSession("test-uuid");
      registerSession("other-session");

      mock.method(Date, "now", () => 1_000);
      sendMail({
        senderSessionId: "other-session",
        recipients: ["test-uuid"],
        body: "ping",
      });
      setLastReadMailId("test-uuid", 1);
      mock.method(Date, "now", () => 2_000);
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["other-session"],
        body: "pong",
      });
      mock.method(Date, "now", () => 3_000);
      sendMail({
        senderSessionId: "other-session",
        recipients: ["test-uuid"],
        body: "still there?",
      });

      await pageMail();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Mail

**← received from other-session** · _Jan 1, 1970, 12:00:01 AM_
ping

**→ sent to other-session** · _Jan 1, 1970, 12:00:02 AM_
pong

**← received from other-session** · _Jan 1, 1970, 12:00:03 AM_ · _not yet delivered_
still there?

`,
      );
    });

    it("heads a background process letter without a recipient", async () => {
      const { spawned } = mockPager();
      registerSession("test-uuid");
      mock.method(Date, "now", () => 1_000);
      reportProcessExit({
        ownerSessionId: "test-uuid",
        body: 'Process 4242 "pnpm test" exited with code 0.',
      });
      setLastReadMailId("test-uuid", 1);
      mock.method(Date, "now", () => 2_000);
      reportProcessExit({
        ownerSessionId: "test-uuid",
        body: 'Process 4243 "pnpm test" was killed by signal SIGKILL.',
      });

      await pageMail();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Mail

**→ background process** · _Jan 1, 1970, 12:00:01 AM_
Process 4242 "pnpm test" exited with code 0.

**→ background process** · _Jan 1, 1970, 12:00:02 AM_ · _not yet delivered_
Process 4243 "pnpm test" was killed by signal SIGKILL.

`,
      );
    });

    it("surrounds the warning with blank lines when isTyped is false", async () => {
      await pageMail();

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No mail${RESET}\n`,
        "\n",
      ]);
    });

    it("prints the error and opens nothing when the log cannot be read", async () => {
      const { spawned } = mockPager();
      registerSession("test-uuid");
      sendMail({
        senderSessionId: "other-session",
        recipients: ["test-uuid"],
        body: "ping",
      });
      mockFailingDatabase();
      actions.terminal.resetStdout();
      const getFailureWrites = mockStdoutWrites();

      await pageMail();

      assert.deepStrictEqual(spawned, []);
      assert.deepStrictEqual(getFailureWrites(), [
        `${RED}‼ Failed to read the mail. Error: database is locked${RESET}\n`,
      ]);
    });

    it("separates every recipient when the session sent the mail", async () => {
      const { spawned } = mockPager();
      registerSession("test-uuid");
      registerSession("other-session");
      registerSession("third-session");
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["other-session", "third-session"],
        body: "fyi",
      });

      await pageMail();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Mail

**→ sent to other-session, third-session** · _Jan 1, 1970, 12:00:00 AM_
fyi

`,
      );
    });

    it("leaves the mail unread so the agent is still told about it", async () => {
      mockPager();
      registerSession("test-uuid");
      sendMail({
        senderSessionId: "other-session",
        recipients: ["test-uuid"],
        body: "ping",
      });

      await pageMail();

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "other-session",
          recipients: ["test-uuid"],
          body: "ping",
          createdAt: 0,
        },
      ]);
    });

    it("uses ASCII arrows when asciiOnly is set", async () => {
      const { spawned } = mockPager();
      actions.config.setAsciiOnly(true);
      registerSession("test-uuid");
      registerSession("other-session");
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["other-session"],
        body: "pong",
      });

      await pageMail();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Mail

**> sent to other-session** · _Jan 1, 1970, 12:00:00 AM_
pong

`,
      );
    });
  });

  describe("pageLastResponse", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints no messages when there is no assistant response", async () => {
      await pageLastResponse({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No llm messages${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageLastResponse();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No llm messages${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageLastResponse();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No llm messages${RESET}\n`,
      ]);
    });

    it("opens the latest assistant response in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setMessages([
        {
          role: "user",
          content: "question",
        },
        {
          role: "assistant",
          content: [
            { type: "text", text: "first" },
            { type: "text", text: "second" },
          ],
        },
      ]);

      await pageLastResponse();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Last response _(4 tokens)_

first
second

`,
      );
    });
  });

  describe("pageLastMessage", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints no messages when there is no user message", () => {
      pageLastMessage({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No user message${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageLastMessage();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No user message${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageLastMessage();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No user message${RESET}\n`,
      ]);
    });

    it("warns when the last typed message is empty", async () => {
      actions.conversation.setTranscript([
        { timestamp: 1, role: "user", message: "older" },
        { timestamp: 2, role: "user", message: "" },
      ]);
      const getWrites = mockStdoutWrites();

      await pageLastMessage();

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No user message${RESET}\n`,
        "\n",
      ]);
    });

    it("opens the latest typed message in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setTranscript([
        { timestamp: 1, role: "user", message: "older" },
        { timestamp: 2, role: "assistant", message: "answer" },
        { timestamp: 3, role: "user", message: "latest question" },
      ]);

      await pageLastMessage();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Last message _(5 tokens)_

latest question

`,
      );
    });

    it("shows the last typed message when the conversation holds a mail letter", async () => {
      mockPagerSpawn();
      actions.conversation.setMessages([
        { role: "user", content: "latest question" },
        { role: "user", content: "other-session at 2024-01-01: a letter" },
      ]);
      actions.conversation.setTranscript([
        { timestamp: 3, role: "user", message: "latest question" },
      ]);

      await pageLastMessage();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Last message _(5 tokens)_

latest question

`,
      );
    });
  });

  describe("pageLastDiff", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints no diffs when there are no diffs", () => {
      pageLastDiff({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageLastDiff();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageLastDiff();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
      ]);
    });

    it("opens the diffs in a pager with a fence per file", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.appendToolEditDiff({
        fileName: "/a.ts",
        diffStdout: "+a\n",
      });
      actions.conversation.appendToolEditDiff({
        fileName: "/b.ts",
        diffStdout: "+b\n",
      });

      await pageLastDiff();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `━━ /a.ts ━━
+a


━━ /b.ts ━━
+b

`,
      );
    });

    it("opens the diffs with collapsed extra trailing newlines", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.appendToolEditDiff({
        fileName: "/a.ts",
        diffStdout: `+a


`,
      });

      await pageLastDiff();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `━━ /a.ts ━━
+a

`,
      );
    });
  });

  describe("pageSummaries", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("opens the summaries list oldest first in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setSummaries([
        { compacted: "older summary", compactedAt: 100, tokens: 10 },
        { compacted: "latest summary", compactedAt: 200, tokens: 20 },
      ]);

      await pageSummaries();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.deepStrictEqual(
        stripAnsi(testFs._files.get("/tmp/lasso-test-uuid.txt") ?? ""),
        `# [lasso] Conversation summaries

## Summary 1 (10 tokens, compacted at Jan 1, 1970, 12:00:00 AM)

older summary

## Summary 2 (20 tokens, compacted at Jan 1, 1970, 12:00:00 AM)

latest summary

`,
      );
    });

    it("prints a message when there are no conversation summaries", () => {
      pageSummaries({ isTyped: true });

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No conversation summaries${RESET}\n`,
        "\n",
      ]);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageSummaries();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No conversation summaries${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageSummaries();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No conversation summaries${RESET}\n`,
      ]);
    });
  });

  describe("pageHistory", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints that history is empty when the transcript is empty", () => {
      pageHistory({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No chat history${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageHistory();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No chat history${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageHistory();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No chat history${RESET}\n`,
      ]);
    });

    it("opens the chat history oldest first in a pager with a heading prepended", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setTranscript([
        {
          timestamp: 1000,
          role: "user",
          message: "older content",
        },
        {
          timestamp: 60000,
          role: "assistant",
          message: "newer content",
        },
      ]);
      await pageHistory();
      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Chat history

Jan 1, 1970, 12:00:01 AM  *user*
older content

Jan 1, 1970, 12:01:00 AM  *assistant*
newer content

`,
      );
    });
  });

  describe("pageLastResponse", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints no messages when there is no assistant response", async () => {
      await pageLastResponse({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No llm messages${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageLastResponse();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No llm messages${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageLastResponse();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No llm messages${RESET}\n`,
      ]);
    });

    it("opens the latest assistant response in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setMessages([
        {
          role: "user",
          content: "question",
        },
        {
          role: "assistant",
          content: [
            { type: "text", text: "first" },
            { type: "text", text: "second" },
          ],
        },
      ]);

      await pageLastResponse();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Last response _(4 tokens)_

first
second

`,
      );
    });
  });

  describe("pageLastMessage", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints no messages when there is no user message", () => {
      pageLastMessage({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No user message${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageLastMessage();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No user message${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageLastMessage();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No user message${RESET}\n`,
      ]);
    });

    it("opens the latest typed message in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setTranscript([
        { timestamp: 1, role: "user", message: "older" },
        { timestamp: 2, role: "assistant", message: "answer" },
        { timestamp: 3, role: "user", message: "latest question" },
      ]);

      await pageLastMessage();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Last message _(5 tokens)_

latest question

`,
      );
    });
  });

  describe("pageLastDiff", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints no diffs when there are no diffs", () => {
      pageLastDiff({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageLastDiff();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageLastDiff();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
      ]);
    });

    it("opens the diffs in a pager with a fence per file", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.appendToolEditDiff({
        fileName: "/a.ts",
        diffStdout: "+a\n",
      });
      actions.conversation.appendToolEditDiff({
        fileName: "/b.ts",
        diffStdout: "+b\n",
      });

      await pageLastDiff();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `━━ /a.ts ━━
+a


━━ /b.ts ━━
+b

`,
      );
    });

    it("opens the diffs with collapsed extra trailing newlines", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.appendToolEditDiff({
        fileName: "/a.ts",
        diffStdout: `+a


`,
      });

      await pageLastDiff();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `━━ /a.ts ━━
+a

`,
      );
    });
  });

  describe("pageSummaries", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("opens the summaries list oldest first in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.conversation.setSummaries([
        { compacted: "older summary", compactedAt: 100, tokens: 10 },
        { compacted: "latest summary", compactedAt: 200, tokens: 20 },
      ]);

      await pageSummaries();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.deepStrictEqual(
        stripAnsi(testFs._files.get("/tmp/lasso-test-uuid.txt") ?? ""),
        `# [lasso] Conversation summaries

## Summary 1 (10 tokens, compacted at Jan 1, 1970, 12:00:00 AM)

older summary

## Summary 2 (20 tokens, compacted at Jan 1, 1970, 12:00:00 AM)

latest summary

`,
      );
    });

    it("prints a message when there are no conversation summaries", () => {
      pageSummaries({ isTyped: true });

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No conversation summaries${RESET}\n`,
        "\n",
      ]);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageSummaries();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No conversation summaries${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageSummaries();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No conversation summaries${RESET}\n`,
      ]);
    });
  });

  describe("pageEditStr", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints that the editor is empty when editor input is null", () => {
      pageEditStr({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ Editor is empty${RESET}\n`,
        "\n",
      ]);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageEditStr();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ Editor is empty${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageEditStr();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ Editor is empty${RESET}\n`,
      ]);
    });

    it("opens the editor input in a pager with a header", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.terminal.setEditorInputValue("editor input");

      await pageEditStr();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Editor content _(4 tokens)_

editor input

`,
      );
    });
  });

  describe("pageSkills", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("opens available skills in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.content.setSkills([
        {
          name: "test-skill",
          description: "A test skill",
          dir: "/skills/test-skill",
          content: "skill content",
          source: "local",
        },
      ]);

      await pageSkills();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available skills:

- **test-skill** _(4-4 tokens)_: A test skill
  /skills/test-skill

`,
      );
      assert.deepStrictEqual(getWrites(), []);
    });

    it("opens skills with model invocation disabled in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.content.setSkills([
        {
          name: "disabled-skill",
          description: "A disabled skill",
          dir: "/skills/disabled-skill",
          content: "skill content",
          disableModelInvocation: true,
          source: "local",
        },
      ]);

      await pageSkills();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available skills:

- **disabled-skill** _(5-4 tokens)_: A disabled skill
  /skills/disabled-skill

`,
      );
      assert.deepStrictEqual(getWrites(), []);
    });

    it("filters out context file skills", async () => {
      mockPagerSpawn();
      actions.content.setSkills([
        {
          name: "__lasso-context-for-/ctx",
          description: "Context for /ctx",
          dir: "/ctx",
          content: "context content",
          source: "local",
        },
        {
          name: "real-skill",
          description: "A real skill",
          dir: "/skills/real",
          content: "skill content",
          source: "local",
        },
      ]);

      await pageSkills();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available skills:

- **real-skill** _(4-4 tokens)_: A real skill
  /skills/real

`,
      );
    });

    it("prints that there are no available skills when skills list is empty", () => {
      pageSkills({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available skills${RESET}\n`,
        "\n",
      ]);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageSkills();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No available skills${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageSkills();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available skills${RESET}\n`,
      ]);
    });
  });

  describe("pageTools", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("opens the harness tools in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");

      await pageTools();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available tools:

- **web_fetch_html** _(75 tokens)_: Fetch a web page by URL and return its readable content, parsed to extract the main article.
- **web_fetch_json** _(67 tokens)_: Fetch a JSON API endpoint by URL and return the parsed JSON response.
- **load_skill** _(59 tokens)_: Load a skill to get specialized instructions
- **bash** _(241 tokens)_: Execute a bash command and return its output.
- **read_image** _(62 tokens)_: Read an image file from disk so you can look at it
- **mcp_list_resources** _(93 tokens)_: List the resources of an mcp server
- **mcp_read_resource** _(72 tokens)_: Read a resource from an mcp server
- **send_mail** _(127 tokens)_: Send mail to one or more Lasso sessions, which read it at their next turn step
- **list_sessions** _(81 tokens)_: List Lasso sessions on this machine with their working directory, last heartbeat, and whether they are still alive; the caller's own row is marked with isSelf
- **run_in_background** _(72 tokens)_: Start a bash command that keeps running after this turn returns, and get its pid
- **read_process_output** _(121 tokens)_: Read the captured stdout, stderr, running state, and exit code of a background process
- **stop_process** _(124 tokens)_: Stop a background process with SIGTERM, then SIGKILL if it is still running after a grace period
- **list_processes** _(62 tokens)_: List the background processes this session supervises, with their command, kind, start time, and state
- **list_subagents** _(64 tokens)_: List the subagents this session launched, with their task, access scope, undelivered mail, and process state
- **launch_subagent** _(4,247 tokens)_: Start a subagent that runs one task in its own headless Lasso session, then waits for mail; it returns the pid and session id immediately, and the child reports by mail rather than returning a result

`,
      );
    });

    it("opens harness and mcp tools in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.mcp.setClientsAndToolSets(
        { first: makeFakeMcpClient() },
        {
          first: makeFakeMcpToolSet({
            mcp_tool__first: makeMcpTool(),
            described_tool__first: {
              ...makeMcpTool(),
              description: "A described MCP tool",
            },
          }),
        },
      );

      await pageTools();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available tools:

- **web_fetch_html** _(75 tokens)_: Fetch a web page by URL and return its readable content, parsed to extract the main article.
- **web_fetch_json** _(67 tokens)_: Fetch a JSON API endpoint by URL and return the parsed JSON response.
- **load_skill** _(59 tokens)_: Load a skill to get specialized instructions
- **bash** _(241 tokens)_: Execute a bash command and return its output.
- **read_image** _(62 tokens)_: Read an image file from disk so you can look at it
- **mcp_list_resources** _(93 tokens)_: List the resources of an mcp server
- **mcp_read_resource** _(72 tokens)_: Read a resource from an mcp server
- **send_mail** _(127 tokens)_: Send mail to one or more Lasso sessions, which read it at their next turn step
- **list_sessions** _(81 tokens)_: List Lasso sessions on this machine with their working directory, last heartbeat, and whether they are still alive; the caller's own row is marked with isSelf
- **run_in_background** _(72 tokens)_: Start a bash command that keeps running after this turn returns, and get its pid
- **read_process_output** _(121 tokens)_: Read the captured stdout, stderr, running state, and exit code of a background process
- **stop_process** _(124 tokens)_: Stop a background process with SIGTERM, then SIGKILL if it is still running after a grace period
- **list_processes** _(62 tokens)_: List the background processes this session supervises, with their command, kind, start time, and state
- **list_subagents** _(64 tokens)_: List the subagents this session launched, with their task, access scope, undelivered mail, and process state
- **launch_subagent** _(4,247 tokens)_: Start a subagent that runs one task in its own headless Lasso session, then waits for mail; it returns the pid and session id immediately, and the child reports by mail rather than returning a result
- **mcp_tool__first** _(22 tokens)_: [no description available]
- **described_tool__first** _(35 tokens)_: A described MCP tool

`,
      );
    });

    it("lists every mcp server's tools without asking the clients", async () => {
      let toolsCallCount = 0;
      const { spawned } = mockPagerSpawn();
      const getWrites = mockStdoutWrites();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      const fakeClient = makeFakeMcpClient({
        tools: () => {
          toolsCallCount += 1;
          return Promise.resolve({});
        },
      });
      actions.mcp.setClientsAndToolSets(
        { first: fakeClient, second: fakeClient, third: fakeClient },
        {
          first: makeFakeMcpToolSet({ mcp_tool__first: makeMcpTool() }),
          second: makeFakeMcpToolSet({
            other_tool__second: {
              ...makeMcpTool(),
              description: "A described MCP tool",
            },
          }),
          third: makeFakeMcpToolSet({}),
        },
      );

      await pageTools();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(toolsCallCount, 0);
      assert.deepStrictEqual(getWrites(), []);
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available tools:

- **web_fetch_html** _(75 tokens)_: Fetch a web page by URL and return its readable content, parsed to extract the main article.
- **web_fetch_json** _(67 tokens)_: Fetch a JSON API endpoint by URL and return the parsed JSON response.
- **load_skill** _(59 tokens)_: Load a skill to get specialized instructions
- **bash** _(241 tokens)_: Execute a bash command and return its output.
- **read_image** _(62 tokens)_: Read an image file from disk so you can look at it
- **mcp_list_resources** _(93 tokens)_: List the resources of an mcp server
- **mcp_read_resource** _(72 tokens)_: Read a resource from an mcp server
- **send_mail** _(127 tokens)_: Send mail to one or more Lasso sessions, which read it at their next turn step
- **list_sessions** _(81 tokens)_: List Lasso sessions on this machine with their working directory, last heartbeat, and whether they are still alive; the caller's own row is marked with isSelf
- **run_in_background** _(72 tokens)_: Start a bash command that keeps running after this turn returns, and get its pid
- **read_process_output** _(121 tokens)_: Read the captured stdout, stderr, running state, and exit code of a background process
- **stop_process** _(124 tokens)_: Stop a background process with SIGTERM, then SIGKILL if it is still running after a grace period
- **list_processes** _(62 tokens)_: List the background processes this session supervises, with their command, kind, start time, and state
- **list_subagents** _(64 tokens)_: List the subagents this session launched, with their task, access scope, undelivered mail, and process state
- **launch_subagent** _(4,247 tokens)_: Start a subagent that runs one task in its own headless Lasso session, then waits for mail; it returns the pid and session id immediately, and the child reports by mail rather than returning a result
- **mcp_tool__first** _(22 tokens)_: [no description available]
- **other_tool__second** _(35 tokens)_: A described MCP tool

`,
      );
    });
  });

  describe("pageContext", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("opens available context files in a pager", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      actions.content.setContextEntries([
        { filePath: "/project/AGENTS.md", content: "context", source: "cwd" },
      ]);

      await pageContext();

      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available context files:

- /project/AGENTS.md _(2 tokens)_

`,
      );
      assert.deepStrictEqual(getWrites(), []);
    });

    it("includes context file skills", async () => {
      mockPagerSpawn();
      actions.content.setContextEntries([
        { filePath: "/project/AGENTS.md", content: "context", source: "cwd" },
      ]);
      actions.content.setSkills([
        {
          name: "__lasso-context-for-/other",
          description: "Context for /other",
          dir: "/other",
          content: "other context",
          source: "local",
        },
        {
          name: "regular-skill",
          description: "A regular skill",
          dir: "/skills/regular",
          content: "skill content",
          source: "local",
        },
      ]);

      await pageContext();

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available context files:

- /project/AGENTS.md _(2 tokens)_
- /other/AGENTS.md _(6-4 tokens)_

`,
      );
    });

    it("prints that there are no available context files when entries list is empty", () => {
      pageContext({ isTyped: true });
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available context files${RESET}\n`,
        "\n",
      ]);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("surrounds the message with blank lines when isTyped is false", async () => {
      await pageContext();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ No available context files${RESET}\n`,
        "\n",
      ]);
    });

    it("does not add spacing when streaming", async () => {
      actions.abortControllers.setApiStream(new AbortController());
      await pageContext();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available context files${RESET}\n`,
      ]);
    });
  });

  describe("printKeymaps", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("prints the keymap list", () => {
      printKeymaps();
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Keymaps:${RESET}\n`,
        '- edit: {"name":"g","ctrl":true}\n',
        "\n",
      ]);
    });
  });

  describe("getAvailableCommandsStr", () => {
    beforeEach(() => {
      resetTestState();
    });

    it("formats builtin and custom commands without token counts by default", () => {
      actions.content.setSlashCommands([
        {
          name: "custom.md",
          filePath: "/test/.lasso/commands/custom.md",
          content: "custom",
        },
      ]);
      assert.strictEqual(
        getAvailableCommandsStr(),
        `- /edit
- /editpage
- /history
- /mail
- /new
- /paste
- /skills
- /context
- /commands
- /keymaps
- /spend
- /tokens
- /id
- /fork
- /config
- /reload
- /initlocal
- /initglobal
- /lastresponse
- /lastmessage
- /repeat
- /lastdiff
- /summaries
- /tools
- /record
- /mcps
- /sessions
- /processes
- /subagents
- /steer
- /test/.lasso/commands/custom.md`,
      );
    });

    it("includes token counts when includeTokenCount is true", () => {
      actions.content.setSlashCommands([
        {
          name: "custom.md",
          filePath: "/test/.lasso/commands/custom.md",
          content: "custom",
        },
      ]);
      assert.strictEqual(
        getAvailableCommandsStr({ includeTokenCount: true }),
        `- /edit
- /editpage
- /history
- /mail
- /new
- /paste
- /skills
- /context
- /commands
- /keymaps
- /spend
- /tokens
- /id
- /fork
- /config
- /reload
- /initlocal
- /initglobal
- /lastresponse
- /lastmessage
- /repeat
- /lastdiff
- /summaries
- /tools
- /record
- /mcps
- /sessions
- /processes
- /subagents
- /steer
- /test/.lasso/commands/custom.md _(2 tokens)_`,
      );
    });
  });

  describe("pageCommands", () => {
    beforeEach(() => {
      resetTestState();
      actions.terminal.resetStdout();
    });

    it("writes builtin and custom commands into the temp file", async () => {
      mockPagerSpawn();
      actions.content.setSlashCommands([
        {
          name: "custom.md",
          filePath: "/test/.lasso/commands/custom.md",
          content: "custom",
        },
      ]);
      await pageCommands();
      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        `# [lasso] Available commands:

- /edit
- /editpage
- /history
- /mail
- /new
- /paste
- /skills
- /context
- /commands
- /keymaps
- /spend
- /tokens
- /id
- /fork
- /config
- /reload
- /initlocal
- /initglobal
- /lastresponse
- /lastmessage
- /repeat
- /lastdiff
- /summaries
- /tools
- /record
- /mcps
- /sessions
- /processes
- /subagents
- /steer
- /test/.lasso/commands/custom.md _(2 tokens)_

`,
      );
      assert.deepStrictEqual(getWrites(), []);
    });

    it("opens commands in a pager via LASSO_PAGER", async () => {
      const { spawned } = mockPagerSpawn();
      testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
      await pageCommands();
      assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
    });
  });

  describe("initKeypress", () => {
    let harness: ReturnType<typeof setupKeypressTests>;

    beforeEach(() => {
      actions.content.setSlashCommands([
        {
          name: "custom",
          filePath: "/test/.lasso/commands/custom.md",
          content: "custom command content",
        },
      ]);
      actions.config.setKeymaps({
        ...defaultConfig.keymaps,
        custom: { name: "c", ctrl: true },
      });
      harness = setupKeypressTests();
    });

    afterEach(() => {
      harness.cleanup();
    });

    describe("types commands into the prompt", () => {
      it("runs the steer keymap against an active stream and editor input", async () => {
        const apiStream = new AbortController();
        actions.abortControllers.setApiStream(apiStream);
        actions.terminal.setEditorInputValue("steering input");
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          steer: { name: "s", ctrl: true },
        });

        harness.emitKey({ name: "s", ctrl: true });
        await harness.flush();

        assert.strictEqual(apiStream.signal.aborted, true);
        assert.strictEqual(isApiStreamCancelledForSteering(apiStream), true);
        assert.deepStrictEqual(harness.writes, []);
      });

      it("types custom slash command into the prompt when its keymap matches", () => {
        harness.emitKey({ name: "c", ctrl: true });
        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "u" } },
          { chunk: "/custom\n", key: undefined },
        ]);
      });

      it("does not type custom slash command when no question is pending", () => {
        actions.abortControllers.setQuestion(null);
        harness.emitKey({ name: "c", ctrl: true });
        assert.deepStrictEqual(harness.writes, []);
      });

      for (const [command, keyName] of [
        ["new", "k"],
        ["keymaps", "p"],
        ["spend", "u"],
        ["tokens", "t"],
        ["fork", "r"],
        ["id", "i"],
        ["reload", "w"],
      ] as const) {
        it(`types /${command} into the prompt when its keymap matches`, () => {
          actions.config.setKeymaps({
            ...defaultConfig.keymaps,
            [command]: { name: keyName, ctrl: true },
          });
          harness.emitKey({ name: keyName, ctrl: true });
          assert.deepStrictEqual(harness.writes, [
            { chunk: null, key: { ctrl: true, name: "u" } },
            { chunk: `/${command}\n`, key: undefined },
          ]);
        });
      }
      for (const [command, keyName] of [
        ["skills", "l"],
        ["context", "n"],
      ] as const) {
        it(`opens the /${command} pager when its keymap matches`, async () => {
          const { spawned } = mockPagerSpawn();
          testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
          actions.abortControllers.setQuestion(null);
          actions.content.setContextEntries([
            {
              filePath: "/project/AGENTS.md",
              content: "context",
              source: "cwd",
            },
          ]);
          actions.content.setSkills([
            {
              name: "test-skill",
              description: "A test skill",
              dir: "/skills/test-skill",
              content: "skill content",
              source: "local",
            },
          ]);
          setMcpClients({ clients: { first: makeFakeMcpClient() } });
          actions.config.setKeymaps({
            ...defaultConfig.keymaps,
            [command]: { name: keyName, ctrl: true },
          });
          harness.emitKey({ name: keyName, ctrl: true });
          await harness.flush();
          assert.deepStrictEqual(harness.writes, []);
          assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
        });
      }

      it("prints MCP servers when the mcps keymap matches", async () => {
        actions.abortControllers.setQuestion(null);
        setMcpClients({ clients: { first: makeFakeMcpClient() } });
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          mcps: { name: "o", ctrl: true },
        });

        harness.emitKey({ name: "o", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(harness.writes, []);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Available MCP servers:${RESET}\n`,
          "- first (fake-server v0.0.0)\n",
          "\n",
        ]);
      });

      it("opens live sessions in a pager when the sessions keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          sessions: { name: "s", ctrl: true },
        });
        addSessionRow({
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          startedAt: 0,
          lastAliveAt: 0,
          parentSessionId: null,
        });

        harness.emitKey({ name: "s", ctrl: true });
        await harness.flush();

        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Sessions

- **test-uuid** (this session)
  - _task_: none
  - _read-only_: no
  - _cwd_: /test-cwd
  - _last heartbeat_: Jan 1, 1970, 12:00:00 AM
  - _alive_: yes
  - _parent_: none
  - _undelivered mail_: 0

`,
        );
        assert.deepStrictEqual(spawned, ["cat /tmp/lasso-test-uuid.txt"]);
        assert.deepStrictEqual(prompts, [true]);
      });

      it("does not type builtin command when no question is pending", () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "k", ctrl: true },
        });
        actions.abortControllers.setQuestion(null);
        harness.emitKey({ name: "k", ctrl: true });
        assert.deepStrictEqual(harness.writes, []);
      });

      it("uses the first matching builtin keymap when commands share a key", () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "x", ctrl: true },
          skills: { name: "x", ctrl: true },
        });
        harness.emitKey({ name: "x", ctrl: true });
        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "u" } },
          { chunk: "/new\n", key: undefined },
        ]);
      });

      it("prefers builtin commands over custom commands on the same key", () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "c", ctrl: true },
        });
        harness.emitKey({ name: "c", ctrl: true });
        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "u" } },
          { chunk: "/new\n", key: undefined },
        ]);
      });
    });

    describe("runs edit and paste", () => {
      it("closes the stdin gate while the editor owns the terminal", async () => {
        actions.abortControllers.setQuestion(null);
        let gateClosedDuringEditor: boolean | undefined;
        const { spawned } = mockEditorSpawn(() => {
          gateClosedDuringEditor = getState().terminal.isStdinGateClosed;
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "draft");
        });

        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(
          {
            spawned,
            gateClosedDuringEditor,
            gateClosedAfter: getState().terminal.isStdinGateClosed,
          },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            gateClosedDuringEditor: true,
            gateClosedAfter: false,
          },
        );
      });

      it("opens the editor on a printable keypress at the prompt when editOnType is on", async () => {
        actions.config.setEditOnType(true);
        actions.terminal.setIsAwaitingMessage(true);
        let editorContent: string | undefined;
        const { spawned } = mockEditorSpawn(() => {
          editorContent = testFs._files.get("/tmp/lasso-test-uuid.txt");
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "draft");
        });
        harness.emitKey({ name: "h" });
        await harness.flush();

        assert.deepStrictEqual(
          { spawned, editorContent },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            editorContent: "h",
          },
        );
      });

      it("leaves a printable keypress on the prompt when editOnType is off", async () => {
        actions.terminal.setIsAwaitingMessage(true);
        const { spawned } = mockEditorSpawn();

        harness.emitKey({ name: "h" });
        await harness.flush();

        assert.deepStrictEqual(
          { spawned, readlineWrites: harness.writes },
          { spawned: [], readlineWrites: [] },
        );
      });

      it("leaves a printable keypress on the exit confirmation with editOnType on", async () => {
        actions.config.setEditOnType(true);
        const { spawned } = mockEditorSpawn();

        harness.emitKey({ name: "y" });
        await harness.flush();

        assert.deepStrictEqual(
          { spawned, readlineWrites: harness.writes },
          { spawned: [], readlineWrites: [] },
        );
      });

      it("runs a keymap instead of the editor with editOnType on", async () => {
        actions.config.setEditOnType(true);
        actions.terminal.setIsAwaitingMessage(true);
        actions.abortControllers.setQuestion(new AbortController());
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "c", ctrl: true },
        });
        const { spawned } = mockEditorSpawn();

        harness.emitKey({ name: "c", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(
          { spawned, readlineWrites: harness.writes },
          {
            spawned: [],
            readlineWrites: [
              { chunk: null, key: { ctrl: true, name: "u" } },
              { chunk: "/new\n", key: undefined },
            ],
          },
        );
      });

      it("opens the editor while initializing with editOnType on", async () => {
        actions.config.setEditOnType(true);
        actions.terminal.setIsInitializing(true);
        actions.abortControllers.setQuestion(null);
        let editorContent: string | undefined;
        const { spawned } = mockEditorSpawn(() => {
          editorContent = testFs._files.get("/tmp/lasso-test-uuid.txt");
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "startup draft");
        });

        harness.emitKey({ name: "t" });
        await harness.flush();

        assert.deepStrictEqual(
          { spawned, editorContent },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            editorContent: "t",
          },
        );
      });

      it("closes the stdin gate while the paste keypress owns the terminal", async () => {
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          paste: { name: "p", ctrl: true },
        });
        mockClipboardPaste("clip");
        let gateClosedDuringEditor: boolean | undefined;
        let editorContentDuringEditor: string | undefined;
        mockEditorSpawn(() => {
          gateClosedDuringEditor = getState().terminal.isStdinGateClosed;
          editorContentDuringEditor = testFs._files.get(
            "/tmp/lasso-test-uuid.txt",
          );
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "pasted");
        });

        harness.emitKey({ name: "p", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(
          {
            gateClosedDuringEditor,
            editorContentDuringEditor,
            gateClosedAfter: getState().terminal.isStdinGateClosed,
          },
          {
            gateClosedDuringEditor: true,
            editorContentDuringEditor: "clip",
            gateClosedAfter: false,
          },
        );
      });

      it("opens the editor for printable input during initialization", async () => {
        actions.terminal.setIsInitializing(true);
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "t", ctrl: false },
        });
        let initialContent = "";
        const { spawned } = mockEditorSpawn(() => {
          initialContent = testFs._files.get("/tmp/lasso-test-uuid.txt") ?? "";
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "startup draft");
        });

        harness.emitKey({ name: "t", ctrl: false });
        await harness.flush();

        assert.deepStrictEqual(
          {
            spawned,
            initialContent,
            editorInputValue: getState().terminal.editorInputValue,
            readlineWrites: harness.writes,
          },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            initialContent: "t",
            editorInputValue: "startup draft",
            readlineWrites: [{ chunk: null, key: { ctrl: true, name: "u" } }],
          },
        );
      });

      it("opens the editor for the edit keymap during initialization", async () => {
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
        actions.terminal.setIsInitializing(true);
        actions.abortControllers.setQuestion(null);
        const { spawned } = mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "ctrl+g draft");
        });

        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(
          {
            spawned,
            editorInputValue: getState().terminal.editorInputValue,
            readlineWrites: harness.writes,
            stdout: getWrites().map(String),
          },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            editorInputValue: "ctrl+g draft",
            readlineWrites: [],
            stdout: ["\r| Initializing… (type to queue a message)"],
          },
        );
      });

      it("keeps the edit keymap ahead of the printable-key fallback during initialization", async () => {
        actions.terminal.setIsInitializing(true);
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          edit: { name: "t", ctrl: false },
        });
        const { spawned } = mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "printable draft");
        });

        harness.emitKey({ name: "t", ctrl: false });
        await harness.flush();

        assert.deepStrictEqual(
          {
            spawned,
            editorInputValue: getState().terminal.editorInputValue,
            readlineWrites: harness.writes,
          },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            editorInputValue: "printable draft",
            readlineWrites: [],
          },
        );
      });

      it("queues nothing and restarts the spinner when the editor is saved empty during initialization", async () => {
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
        actions.terminal.setIsInitializing(true);
        actions.abortControllers.setQuestion(null);
        mockEditorSpawn();

        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(
          {
            editorInputValue: getState().terminal.editorInputValue,
            stdout: getWrites().map(String),
          },
          {
            editorInputValue: null,
            stdout: ["\r| Initializing… (type to queue a message)"],
          },
        );
      });

      it("opens the editor with the clipboard for the paste keymap during initialization", async () => {
        actions.terminal.setIsInitializing(true);
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          paste: { name: "v", ctrl: true },
        });
        mockClipboardPaste("world");
        let initialContent = "";
        const { spawned } = mockEditorSpawn(() => {
          initialContent = testFs._files.get("/tmp/lasso-test-uuid.txt") ?? "";
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "hello world modified");
        });

        harness.emitKey({ name: "v", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(
          {
            spawned,
            initialContent,
            editorInputValue: getState().terminal.editorInputValue,
          },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            initialContent: "world",
            editorInputValue: "hello world modified",
          },
        );
      });

      it("opens the editor with the first character typed during an API call", async () => {
        actions.abortControllers.setQuestion(null);
        actions.abortControllers.setApiStream(new AbortController());
        let initialContent = "";
        const { spawned } = mockEditorSpawn(() => {
          initialContent = testFs._files.get("/tmp/lasso-test-uuid.txt") ?? "";
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "saved draft");
        });

        harness.emitKey({ name: "t" });
        await harness.flush();

        assert.deepStrictEqual(
          {
            spawned,
            initialContent,
            editorInputValue: getState().terminal.editorInputValue,
            apiStreamActive: getState().abortControllers.apiStream !== null,
          },
          {
            spawned: ["vi '/tmp/lasso-test-uuid.txt'"],
            initialContent: "t",
            editorInputValue: "saved draft",
            apiStreamActive: true,
          },
        );
      });

      it("ignores non-printable keys during an API call", async () => {
        actions.abortControllers.setQuestion(null);
        actions.abortControllers.setApiStream(new AbortController());
        const { spawned } = mockEditorSpawn();

        harness.emitKey({ name: "left" }, "");
        await harness.flush();
        harness.emitKey({ name: "return" }, "\r");
        await harness.flush();

        assert.deepStrictEqual(spawned, []);
      });

      it("keeps configured keymaps ahead of the automatic editor trigger", async () => {
        actions.abortControllers.setQuestion(null);
        actions.abortControllers.setApiStream(new AbortController());
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "t", ctrl: false },
        });
        const { spawned } = mockEditorSpawn();

        harness.emitKey({ name: "t", ctrl: false });
        await harness.flush();

        assert.deepStrictEqual(spawned, []);
      });

      it("discards the trigger character when the editor closes without saving", async () => {
        actions.abortControllers.setQuestion(null);
        actions.abortControllers.setApiStream(new AbortController());
        mockEditorSpawn();

        harness.emitKey({ name: "t" });
        await harness.flush();

        assert.deepStrictEqual(
          {
            editorInputValue: getState().terminal.editorInputValue,
            apiStreamActive: getState().abortControllers.apiStream !== null,
            readlineWrites: harness.writes,
          },
          {
            editorInputValue: null,
            apiStreamActive: true,
            readlineWrites: [{ chunk: null, key: { ctrl: true, name: "u" } }],
          },
        );
      });

      it("ignores keymaps while the stop-recording question is pending", async () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "k", ctrl: true },
        });
        actions.terminal.setIsNonBlockingProcessOngoing(true);
        harness.emitKey({ name: "k", ctrl: true });
        await harness.flush();
        assert.deepStrictEqual(harness.writes, []);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("ignores keymaps while recording", async () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "k", ctrl: true },
        });
        actions.terminal.setIsRecording(true);
        harness.emitKey({ name: "k", ctrl: true });
        await harness.flush();
        assert.deepStrictEqual(harness.writes, []);
      });

      it("ignores keymaps while executing user input", async () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "k", ctrl: true },
        });
        actions.terminal.setIsExecutingUserInput(true);
        harness.emitKey({ name: "k", ctrl: true });
        await harness.flush();
        assert.deepStrictEqual(harness.writes, []);
      });

      it("runs the record keymap and toggles isRecording around it", async () => {
        let recordingDuringQuestion: boolean | undefined;
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          record: { name: "r", ctrl: true },
        });
        testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
        actions.config.setTranscriptionSdkProvider("openai");
        actions.config.setTranscriptionModel("gpt-4o-transcribe");
        actions.terminal.setRl(
          makeFakeRl({
            question: () => {
              recordingDuringQuestion = getState().terminal.isRecording;
              return Promise.resolve("");
            },
          }),
        );
        actions.terminal.resetStdout();
        mockRecording();
        mockTranscription("hello from the mic");
        harness.emitKey({ name: "r", ctrl: true });
        assert.strictEqual(getState().terminal.isRecording, true);
        await harness.flush();
        assert.strictEqual(recordingDuringQuestion, true);
        assert.strictEqual(getState().terminal.isRecording, false);
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "[Message transcribed; may contain errors] hello from the mic",
        );
      });

      it("appends transcription after the delimiter when the editor has content", async () => {
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          record: { name: "r", ctrl: true },
        });
        testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
        actions.config.setTranscriptionSdkProvider("openai");
        actions.config.setTranscriptionModel("gpt-4o-transcribe");
        actions.terminal.setRl(
          makeFakeRl({ question: () => Promise.resolve("") }),
        );
        actions.terminal.appendEditorInputValue("draft\n");
        actions.terminal.resetStdout();
        mockRecording();
        mockTranscription("hello from the mic");
        harness.emitKey({ name: "r", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "draft\n\n..\n[Message transcribed; may contain errors] hello from the mic",
        );
      });

      it("does not append an empty transcription to the editor", async () => {
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          record: { name: "r", ctrl: true },
        });
        testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
        actions.config.setTranscriptionSdkProvider("openai");
        actions.config.setTranscriptionModel("gpt-4o-transcribe");
        actions.terminal.setRl(
          makeFakeRl({ question: () => Promise.resolve("") }),
        );
        actions.terminal.resetStdout();
        mockRecording();
        mockTranscription("");
        harness.emitKey({ name: "r", ctrl: true });
        await harness.flush();
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("runs edit command when its keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "  edited  ");
        });
        harness.emitKey({ name: "g", ctrl: true });
        assert.strictEqual(
          getState().terminal.isNonBlockingProcessOngoing,
          true,
        );
        await harness.flush();
        assert.deepStrictEqual(prompts, []);
        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "e" } },
          { chunk: null, key: { ctrl: true, name: "u" } },
          { chunk: "edited", key: undefined },
        ]);
        assert.strictEqual(getState().terminal.editorInputValue, "  edited  ");
        assert.strictEqual(
          getState().terminal.isNonBlockingProcessOngoing,
          false,
        );
      });

      it("runs paste command with clipboard when its keymap matches", async () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          paste: { name: "v", ctrl: true },
        });
        mockClipboardPaste("world");
        mockEditorSpawn(() => {
          testFs.writeFile(
            "/tmp/lasso-test-uuid.txt",
            "  hello world modified  \n",
          );
        });
        harness.emitKey({ name: "v", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "  hello world modified  \n",
        );
      });

      it("replays stdout printed while the editor was open and clears the buffer", async () => {
        const getWrites = mockStdoutWrites();
        mockEditorSpawn(() => {
          print.doing("during editor");
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "");
        });
        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.strictEqual(
          getState().terminal.bufferedStdoutWhileEditorOpen,
          "",
        );
        assert.deepStrictEqual(getWrites(), [
          `${PURPLE}⚗ during editor${RESET}\n`,
        ]);
      });

      it("does not replay buffered stdout from a previous editor session", async () => {
        const getWrites = mockStdoutWrites();
        mockEditorSpawn(() => {
          print.doing("first");
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "");
        });
        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        mockEditorSpawn(() => {
          print.doing("second");
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "");
        });
        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(getWrites(), [
          `${PURPLE}⚗ first${RESET}\n`,
          `${PURPLE}⚗ second${RESET}\n`,
        ]);
      });

      it("flushes buffered stdout before restarting the loading state spinner", async () => {
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
        const spinnerFrames = mockSetInterval();
        mockClearInterval(spinnerFrames);
        actions.abortControllers.setApiStream(new AbortController());
        mockEditorSpawn(() => {
          print.doing("during editor");
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "");
        });
        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(getWrites(), [
          `${PURPLE}⚗ during editor${RESET}\n`,
          "\r|",
        ]);
      });

      it("redraws the pending question prompt after a cancelled edit", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "");
        });
        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();
        assert.deepStrictEqual(prompts, [true]);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("reserves prompt-prefix columns when truncating editor text", async () => {
        mock.method(processDeps.stdout, "getColumns", () => 10);
        actions.config.setPromptPrefix(">>>>>>");
        mockEditorSpawn(() => {
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "abcdefghij");
        });
        harness.emitKey({ name: "g", ctrl: true });
        await harness.flush();

        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "e" } },
          { chunk: null, key: { ctrl: true, name: "u" } },
          { chunk: "abc…", key: undefined },
        ]);
      });
    });

    describe("pages history and the last turn", () => {
      it("opens chat history in a pager when history keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        actions.content.setBatAvailable(true);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          history: { name: "h", ctrl: true },
        });
        actions.conversation.setTranscript([
          {
            timestamp: 0,
            role: "user",
            message: "log content",
          },
        ]);
        harness.emitKey({ name: "h", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          spawned[0],
          batPagerCmd("/tmp/lasso-test-uuid.txt", "end", "markdown"),
        );
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Chat history

Jan 1, 1970, 12:00:00 AM  *user*
log content

`,
        );
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(prompts, [true]);
      });

      it("does not redraw the prompt after paging chat history without a pending question", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        actions.content.setBatAvailable(true);
        actions.abortControllers.setQuestion(null);
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          history: { name: "h", ctrl: true },
        });
        actions.conversation.setTranscript([
          {
            timestamp: 0,
            role: "user",
            message: "log content",
          },
        ]);
        harness.emitKey({ name: "h", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          spawned[0],
          batPagerCmd("/tmp/lasso-test-uuid.txt", "end", "markdown"),
        );
        assert.deepStrictEqual(prompts, []);
      });

      it("opens the last response in a pager when lastresponse keymap matches and redraws the pending question prompt", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          lastresponse: { name: "u", ctrl: true },
        });
        actions.conversation.setMessages([
          {
            role: "user",
            content: "question",
          },
          {
            role: "assistant",
            content: [{ type: "text", text: "first" }],
          },
        ]);
        harness.emitKey({ name: "u", ctrl: true });
        await harness.flush();
        assert.deepStrictEqual(spawned, ["nano /tmp/lasso-test-uuid.txt"]);
        assert.deepStrictEqual(prompts, [true]);
      });

      it("opens diffs from the last turn in a pager when lastdiff keymap matches and redraws the pending question prompt", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          lastdiff: { name: "o", ctrl: true },
        });
        actions.conversation.appendToolEditDiff({
          fileName: "/a.ts",
          diffStdout: "+a\n",
        });
        harness.emitKey({ name: "o", ctrl: true });
        await harness.flush();
        assert.deepStrictEqual(spawned, ["nano /tmp/lasso-test-uuid.txt"]);
        assert.deepStrictEqual(prompts, [true]);
      });
    });

    describe("opens pages", () => {
      it("opens editor input in a pager when editpage keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          editpage: { name: "e", ctrl: true },
        });
        actions.terminal.setEditorInputValue("editor input");
        harness.emitKey({ name: "e", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Editor content _(4 tokens)_

editor input

`,
        );
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(prompts, [true]);
        assert.deepStrictEqual(spawned, ["cat /tmp/lasso-test-uuid.txt"]);
      });

      it("opens config in a pager when config keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          config: { name: "q", ctrl: true },
        });
        harness.emitKey({ name: "q", ctrl: true });
        await harness.flush();
        assert.match(
          testFs._files.get("/tmp/lasso-test-uuid.txt") ?? "",
          /# Applied config/,
        );
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(prompts, [true]);
        assert.deepStrictEqual(spawned, ["cat /tmp/lasso-test-uuid.txt"]);
      });

      it("opens available commands in a pager when commands keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          commands: { name: "o", ctrl: true },
        });
        harness.emitKey({ name: "o", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Available commands:

- /edit
- /editpage
- /history
- /mail
- /new
- /paste
- /skills
- /context
- /commands
- /keymaps
- /spend
- /tokens
- /id
- /fork
- /config
- /reload
- /initlocal
- /initglobal
- /lastresponse
- /lastmessage
- /repeat
- /lastdiff
- /summaries
- /tools
- /record
- /mcps
- /sessions
- /processes
- /subagents
- /steer
- /test/.lasso/commands/custom.md _(7 tokens)_

`,
        );
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(prompts, [true]);
        assert.deepStrictEqual(spawned, ["cat /tmp/lasso-test-uuid.txt"]);
      });

      it("opens available tools in a pager when tools keymap matches", async () => {
        const prompts: boolean[] = [];
        mock.method(harness.rl, "prompt", (arg: boolean) => {
          prompts.push(arg);
        });
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          tools: { name: ".", ctrl: true },
        });
        harness.emitKey({ name: ".", ctrl: true });
        await harness.flush();
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Available tools:

- **web_fetch_html** _(75 tokens)_: Fetch a web page by URL and return its readable content, parsed to extract the main article.
- **web_fetch_json** _(67 tokens)_: Fetch a JSON API endpoint by URL and return the parsed JSON response.
- **load_skill** _(59 tokens)_: Load a skill to get specialized instructions
- **bash** _(241 tokens)_: Execute a bash command and return its output.
- **read_image** _(62 tokens)_: Read an image file from disk so you can look at it
- **mcp_list_resources** _(93 tokens)_: List the resources of an mcp server
- **mcp_read_resource** _(72 tokens)_: Read a resource from an mcp server
- **send_mail** _(127 tokens)_: Send mail to one or more Lasso sessions, which read it at their next turn step
- **list_sessions** _(81 tokens)_: List Lasso sessions on this machine with their working directory, last heartbeat, and whether they are still alive; the caller's own row is marked with isSelf
- **run_in_background** _(72 tokens)_: Start a bash command that keeps running after this turn returns, and get its pid
- **read_process_output** _(121 tokens)_: Read the captured stdout, stderr, running state, and exit code of a background process
- **stop_process** _(124 tokens)_: Stop a background process with SIGTERM, then SIGKILL if it is still running after a grace period
- **list_processes** _(62 tokens)_: List the background processes this session supervises, with their command, kind, start time, and state
- **list_subagents** _(64 tokens)_: List the subagents this session launched, with their task, access scope, undelivered mail, and process state
- **launch_subagent** _(4,247 tokens)_: Start a subagent that runs one task in its own headless Lasso session, then waits for mail; it returns the pid and session id immediately, and the child reports by mail rather than returning a result

`,
        );
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(prompts, [true]);
        assert.deepStrictEqual(spawned, ["cat /tmp/lasso-test-uuid.txt"]);
      });
    });

    describe("key matching and loading", () => {
      it("does nothing on unmatched keys", () => {
        harness.emitKey({ name: "x", ctrl: true });
        assert.deepStrictEqual(harness.writes, []);
      });

      it("clears the line on unmatched keys during loading", () => {
        actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
        harness.emitKey({ name: "z", ctrl: true });
        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "u" } },
        ]);
        assert.deepStrictEqual(getWrites(), []);
      });

      it("types keymap command while loading when a question is pending", () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "k", ctrl: true },
        });
        actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
        harness.emitKey({ name: "k", ctrl: true });
        assert.deepStrictEqual(harness.writes, [
          { chunk: null, key: { ctrl: true, name: "u" } },
          { chunk: "/new\n", key: undefined },
        ]);
      });

      it("does not clear the line for matched keys during loading", () => {
        actions.config.setKeymaps({
          ...defaultConfig.keymaps,
          new: { name: "k", ctrl: true },
        });
        actions.abortControllers.setQuestion(null);
        actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
        harness.emitKey({ name: "k", ctrl: true });
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(harness.writes, []);
      });
    });

    describe("cancels the pending ding", () => {
      async function expectDingCancelled(key: Key, char = key.name) {
        actions.config.setDingOnIdle(true);
        const timeouts = mockSetTimeout();
        const getWrites = mockStdoutWrites();
        armDing();
        const timeout = timeouts[0];
        assert(timeout !== undefined);

        harness.emitKey(key, char);
        await harness.flush();
        timeout();

        assert.deepStrictEqual(
          { isCleared: timeout.isCleared, writes: getWrites() },
          { isCleared: true, writes: [] },
        );
      }

      it("cancels the pending ding on a printable key typed into an unsubmitted message", async () => {
        await expectDingCancelled({ name: "h" });
      });

      it("cancels the pending ding on the enter key", async () => {
        await expectDingCancelled({ name: "return" }, "\r");
      });

      it("cancels the pending ding on an arrow key", async () => {
        await expectDingCancelled({ name: "up" }, "");
      });

      it("cancels the pending ding on a ctrl chord that runs no command", async () => {
        await expectDingCancelled({ name: "x", ctrl: true });
      });

      it("does not clear a ding armed after a keypress with nothing pending", () => {
        actions.config.setDingOnIdle(true);
        harness.emitKey({ name: "h" });
        const timeouts = mockSetTimeout();
        const getWrites = mockStdoutWrites();

        armDing();
        const timeout = timeouts[0];
        assert(timeout !== undefined);
        timeout();

        assert.deepStrictEqual(
          { isCleared: timeout.isCleared, writes: getWrites() },
          { isCleared: false, writes: ["\u0007"] },
        );
      });

      it("cannot cancel a ding a turn arms after a keypress during that turn", async () => {
        actions.config.setDingOnIdle(true);
        actions.abortControllers.setApiStream(new AbortController());
        const timeouts = mockSetTimeout();
        const getWrites = mockStdoutWrites();

        harness.emitKey({ name: "h" });
        await harness.flush();
        assert.deepStrictEqual(timeouts.length, 0);

        armDing();
        const timeout = timeouts[0];
        assert(timeout !== undefined);
        timeout();

        assert.deepStrictEqual(getWrites(), ["\u0007"]);
      });
    });
  });

  describe("steerCommand", () => {
    afterEach(() => {
      mock.restoreAll();
    });

    beforeEach(() => {
      setupTestContext();
    });

    it("warns when no agent turn is active", () => {
      const getWrites = mockStdoutWrites();

      steerCommand();

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${YELLOW}▲ /steer can only be triggered during an ongoing agent turn${RESET}\n`,
        "\n",
      ]);
    });

    it("warns when editor input is empty during an agent turn", () => {
      const apiStream = new AbortController();
      actions.abortControllers.setApiStream(apiStream);
      const getWrites = mockStdoutWrites();

      steerCommand();

      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ The editor is empty, unable to steer${RESET}\n`,
      ]);
      assert.strictEqual(apiStream.signal.aborted, false);
    });
  });

  describe("resolveSlashCommand", () => {
    beforeEach(() => {
      actions.terminal.setRl(makeFakeRl({ line: "" }));
      mockExecaSyncSuccess();
    });

    describe("editing commands", () => {
      it("handles /edit command", async () => {
        const result = await resolveSlashCommand("/edit");
        assert.strictEqual(result, null);
      });

      it("handles /editpage command by opening the current editor input in a pager", async () => {
        mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.terminal.setEditorInputValue("editor input");
        const result = await resolveSlashCommand("/editpage");
        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Editor content _(4 tokens)_

editor input

`,
        );
      });

      it("handles /edit command and logs editor content to the transcript", async () => {
        let gateClosedDuringEditor: boolean | undefined;
        mockEditorSpawn(() => {
          gateClosedDuringEditor = getState().terminal.isStdinGateClosed;
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "from editor");
        });
        const result = await resolveSlashCommand("/edit");
        await flushPromises();
        assert.strictEqual(result, "from editor\n");
        assert.deepStrictEqual(
          {
            gateClosedDuringEditor,
            gateClosedAfter: getState().terminal.isStdinGateClosed,
            nonBlockingAfter: getState().terminal.isNonBlockingProcessOngoing,
          },
          {
            gateClosedDuringEditor: true,
            gateClosedAfter: false,
            nonBlockingAfter: false,
          },
        );
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "from editor\n" },
        ]);
      });

      it("handles /paste command and logs editor content to the transcript", async () => {
        mockClipboardPaste("clip");
        let gateClosedDuringEditor: boolean | undefined;
        let editorContentDuringEditor: string | undefined;
        mockEditorSpawn(() => {
          gateClosedDuringEditor = getState().terminal.isStdinGateClosed;
          editorContentDuringEditor = testFs._files.get(
            "/tmp/lasso-test-uuid.txt",
          );
          testFs.writeFile("/tmp/lasso-test-uuid.txt", "pasted content");
        });
        const result = await resolveSlashCommand("/paste");
        await flushPromises();
        assert.strictEqual(result, "pasted content\n");
        assert.deepStrictEqual(
          {
            gateClosedDuringEditor,
            editorContentDuringEditor,
            gateClosedAfter: getState().terminal.isStdinGateClosed,
            nonBlockingAfter: getState().terminal.isNonBlockingProcessOngoing,
          },
          {
            gateClosedDuringEditor: true,
            editorContentDuringEditor: "clip",
            gateClosedAfter: false,
            nonBlockingAfter: false,
          },
        );
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "pasted content\n" },
        ]);
      });
    });

    describe("state commands", () => {
      it("handles /new command", async () => {
        const result = await resolveSlashCommand("/new");
        assert.strictEqual(result, null);
      });

      it("warns that /steer must be triggered by a keymap", async () => {
        const getWrites = mockStdoutWrites();

        const result = await resolveSlashCommand("/steer");

        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${YELLOW}▲ /steer can only be triggered via a keymap during an ongoing agent turn${RESET}\n`,
          "\n",
        ]);
      });

      it("rejects /model with args", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.config.setModel("old");
        actions.content.setSlashCommands([
          {
            name: "known",
            filePath: "/test-cwd/.lasso/commands/known.md",
            content: "known content",
          },
        ]);
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/model new-model");
        assert.strictEqual(result, null);
        assert.strictEqual(getState().config.model, "old");
        assert.deepStrictEqual(getWrites(), []);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("rejects /model without args", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.config.setModel("gpt-4");
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/model");
        assert.strictEqual(result, null);
        assert.strictEqual(getState().config.model, "gpt-4");
        assert.deepStrictEqual(getWrites(), []);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("handles /skills command", async () => {
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/skills");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}▲ No available skills${RESET}\n`,
          "\n",
        ]);
      });

      it("handles /context command", async () => {
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/context");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}▲ No available context files${RESET}\n`,
          "\n",
        ]);
      });
      it("handles /mcps command", async () => {
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/mcps");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${YELLOW}▲ No available MCP servers${RESET}\n`,
          "\n",
        ]);
      });

      it("handles /sessions command by opening the session list", async () => {
        mockPagerSpawn();
        addSessionRow({
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          startedAt: 0,
          lastAliveAt: 0,
          parentSessionId: null,
        });

        const result = await resolveSlashCommand("/sessions");

        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Sessions

- **test-uuid** (this session)
  - _task_: none
  - _read-only_: no
  - _cwd_: /test-cwd
  - _last heartbeat_: Jan 1, 1970, 12:00:00 AM
  - _alive_: yes
  - _parent_: none
  - _undelivered mail_: 0

`,
        );
      });

      it("warns without opening a pager for /sessions when the registry is empty", async () => {
        const { spawned } = mockPagerSpawn();

        const result = await resolveSlashCommand("/sessions");

        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${YELLOW}▲ No live sessions${RESET}\n`,
        ]);
        assert.deepStrictEqual(spawned, []);
      });

      it("prints the supervised processes for /processes", async () => {
        actions.content.setBatAvailable(true);
        const { children } = mockBackgroundSpawn();
        startBackgroundProcess("npm run dev");
        assert(children[0] !== undefined);
        children[0].emit("exit", 3, null);
        const { spawned } = mockPagerSpawn();

        const result = await resolveSlashCommand("/processes");

        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(spawned, [
          batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
        ]);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Processes

1. \`npm run dev\`
    - _pid_: 4242
    - _kind_: command
    - _state_: exit code 3

`,
        );
      });
    });

    describe("record commands", () => {
      it("handles /record command and logs the recording to the transcript", async () => {
        testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
        actions.config.setTranscriptionSdkProvider("openai");
        actions.config.setTranscriptionModel("gpt-4o-transcribe");
        actions.terminal.resetStdout();
        let recordingDuringQuestion: boolean | undefined;
        let gateClosedDuringQuestion: boolean | undefined;
        actions.terminal.setRl(
          makeFakeRlWithWrites({
            question: () => {
              recordingDuringQuestion = getState().terminal.isRecording;
              gateClosedDuringQuestion = getState().terminal.isStdinGateClosed;
              return Promise.resolve("");
            },
          }).rl,
        );
        assert.strictEqual(getState().terminal.isRecording, false);
        mockRecording();
        mockTranscription("hello from the mic");
        testFs._files.set("/tmp/lasso-test-uuid.wav", "wav recording bytes");
        const result = await resolveSlashCommand("/record");
        assert.strictEqual(
          result,
          "[Message transcribed; may contain errors] hello from the mic",
        );
        assert.strictEqual(recordingDuringQuestion, true);
        assert.strictEqual(gateClosedDuringQuestion, false);
        assert.strictEqual(getState().terminal.isRecording, false);
        assert.deepStrictEqual(getState().conversation.transcript, [
          {
            timestamp: 0,
            role: "user",
            message:
              "[Message transcribed; may contain errors] hello from the mic",
          },
        ]);
      });

      it("handles /record command without transcription config by printing a warning", async () => {
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/record");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${YELLOW}▲ Warning! You're missing required configuration options for /record.
- Set the \`LASSO_TRANSCRIPTION_API_KEY\` environment variable, e.g. \`export LASSO_TRANSCRIPTION_API_KEY=...\`
- Set \`transcriptionSdkProvider\` in your config file (\`openai\` or \`google\`)
- Set \`transcriptionModel\` in your config file${RESET}
`,
        ]);
      });
    });

    describe("paging commands", () => {
      it("handles /history command by opening chat history in a pager", async () => {
        mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.conversation.setTranscript([
          {
            timestamp: 0,
            role: "user",
            message: "log content",
          },
        ]);
        const result = await resolveSlashCommand("/history");
        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Chat history

Jan 1, 1970, 12:00:00 AM  *user*
log content

`,
        );
      });

      it("handles /lastmessage command by opening the last user message in a pager", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.conversation.setTranscript([
          {
            role: "user",
            message: "question",
            timestamp: 1,
          },
        ]);
        const result = await resolveSlashCommand("/lastmessage");
        assert.strictEqual(result, null);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("handles /lastdiff command by opening the last turn diffs in a pager", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.conversation.appendToolEditDiff({
          fileName: "/a.ts",
          diffStdout: "+a\n",
        });
        actions.conversation.appendToolEditDiff({
          fileName: "/b.ts",
          diffStdout: "+b\n",
        });
        const result = await resolveSlashCommand("/lastdiff");
        assert.strictEqual(result, null);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `━━ /a.ts ━━
+a


━━ /b.ts ━━
+b

`,
        );
      });

      it("prints no diffs message when a /lastdiff command has no diffs", async () => {
        actions.terminal.resetStdout();
        const { spawned } = mockPagerSpawn();
        const result = await resolveSlashCommand("/lastdiff");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${YELLOW}▲ No diffs from the last turn${RESET}\n`,
          "\n",
        ]);
        assert.deepStrictEqual(spawned, []);
      });

      it("handles /tools command by opening the tools list in a pager", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        const result = await resolveSlashCommand("/tools");
        assert.strictEqual(result, null);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("handles /commands command by opening commands in a pager", async () => {
        mockPagerSpawn();
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/commands");
        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# [lasso] Available commands:

- /edit
- /editpage
- /history
- /mail
- /new
- /paste
- /skills
- /context
- /commands
- /keymaps
- /spend
- /tokens
- /id
- /fork
- /config
- /reload
- /initlocal
- /initglobal
- /lastresponse
- /lastmessage
- /repeat
- /lastdiff
- /summaries
- /tools
- /record
- /mcps
- /sessions
- /processes
- /subagents
- /steer

`,
        );
      });

      it("handles /config command by opening combined config in a pager", async () => {
        mockPager();
        testProcessArgv._set(["--model", "flag-model", "--reasoning", "high"]);
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/config");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), []);
        assertConfigPage({
          appliedJson: `{
  "model": "main-model",
  "sdkProvider": "anthropic",
  "apiKeyEnv": "LASSO_API_KEY",
  "transcriptionApiKeyEnv": "LASSO_TRANSCRIPTION_API_KEY",
  "pricingPerModel": {},
  "contextWindowPerModel": {},
  "keymaps": {
    "edit": {
      "name": "g",
      "ctrl": true
    }
  },
  "skillGlobs": {
    "include": [],
    "exclude": []
  },
  "slashCommandGlobs": {
    "include": [],
    "exclude": []
  },
  "contextFileGlobs": {
    "include": [],
    "exclude": []
  },
  "subagentModels": [],
  "loadingStateFrameDuration": 80,
  "loadingStateFrames": [
    "|",
    "/",
    "-",
    "\\\\"
  ],
  "promptPrefix": "> ",
  "suppressConfigWarnings": false,
  "asciiOnly": false,
  "suppressStartupDurations": false,
  "suppressToolEditDiffs": false,
  "editOnType": false,
  "editorPaneHeight": null,
  "dingOnIdle": false,
  "dingCommand": null,
  "dingDelay": 3000,
  "messageQueueDelimiter": "..",
  "reasoning": "provider-default",
  "mcps": {}
}`,
          argvYaml: `model: flag-model
reasoning: high`,
          localYaml: "",
          globalYaml: "",
        });
      });

      it("shows the argv override that the applied config was resolved from", async () => {
        mockPager();
        testProcessArgv._set(["--model", "flag-model", "--reasoning", "high"]);
        await initState({ argv: processDeps.argv() });
        const getPostInitWrites = mockStdoutWrites();
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/config");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getPostInitWrites(), []);
        assertConfigPage({
          appliedJson: `{
  "model": "flag-model",
  "sdkProvider": "__MISSING__",
  "apiKeyEnv": "LASSO_API_KEY",
  "transcriptionApiKeyEnv": "LASSO_TRANSCRIPTION_API_KEY",
  "pricingPerModel": {},
  "contextWindowPerModel": {},
  "keymaps": {
    "edit": {
      "name": "g",
      "ctrl": true
    }
  },
  "skillGlobs": {
    "include": [],
    "exclude": []
  },
  "slashCommandGlobs": {
    "include": [],
    "exclude": []
  },
  "contextFileGlobs": {
    "include": [],
    "exclude": []
  },
  "subagentModels": [
    "flag-model"
  ],
  "loadingStateFrameDuration": 80,
  "loadingStateFrames": [
    "|",
    "/",
    "-",
    "\\\\"
  ],
  "promptPrefix": "> ",
  "suppressConfigWarnings": false,
  "asciiOnly": false,
  "suppressStartupDurations": false,
  "suppressToolEditDiffs": false,
  "editOnType": false,
  "editorPaneHeight": null,
  "dingOnIdle": false,
  "dingCommand": null,
  "dingDelay": 3000,
  "messageQueueDelimiter": "..",
  "reasoning": "high",
  "mcps": {}
}`,
          argvYaml: `model: flag-model
reasoning: high`,
          localYaml: "{}",
          globalYaml: "{}",
        });
      });

      it("renders an empty argv section when argv carries no config flags", async () => {
        mockPager();
        testProcessArgv._set(["--mode", "oneshot", "--readOnly"]);
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/config");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), []);
        assertConfigPage({
          appliedJson: `{
  "model": "main-model",
  "sdkProvider": "anthropic",
  "apiKeyEnv": "LASSO_API_KEY",
  "transcriptionApiKeyEnv": "LASSO_TRANSCRIPTION_API_KEY",
  "pricingPerModel": {},
  "contextWindowPerModel": {},
  "keymaps": {
    "edit": {
      "name": "g",
      "ctrl": true
    }
  },
  "skillGlobs": {
    "include": [],
    "exclude": []
  },
  "slashCommandGlobs": {
    "include": [],
    "exclude": []
  },
  "contextFileGlobs": {
    "include": [],
    "exclude": []
  },
  "subagentModels": [],
  "loadingStateFrameDuration": 80,
  "loadingStateFrames": [
    "|",
    "/",
    "-",
    "\\\\"
  ],
  "promptPrefix": "> ",
  "suppressConfigWarnings": false,
  "asciiOnly": false,
  "suppressStartupDurations": false,
  "suppressToolEditDiffs": false,
  "editOnType": false,
  "editorPaneHeight": null,
  "dingOnIdle": false,
  "dingCommand": null,
  "dingDelay": 3000,
  "messageQueueDelimiter": "..",
  "reasoning": "provider-default",
  "mcps": {}
}`,
          argvYaml: "{}",
          localYaml: "",
          globalYaml: "",
        });
      });

      it("handles /keymaps command", async () => {
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/keymaps");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Keymaps:${RESET}\n`,
          '- edit: {"name":"g","ctrl":true}\n',
          "\n",
        ]);
      });

      it("prints usage when /keymaps receives arguments", async () => {
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/keymaps unexpected");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          `${RED}‼ Usage: /keymaps${RESET}\n`,
        ]);
      });
    });

    describe("spend and resume commands", () => {
      it("handles /spend command", async () => {
        actions.terminal.resetStdout();
        actions.config.setModel("unknown-model");
        const result = await resolveSlashCommand("/spend");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Spend:${RESET}\n`,
          "- Session: 0 tokens\n",
          "\n",
        ]);
      });

      it("handles /spend command with a spend limit", async () => {
        actions.terminal.resetStdout();
        actions.config.setModel("claude-haiku-4-5");
        actions.config.setPricingPerModel({
          "claude-haiku-4-5": {
            inputPerMillion: 1,
            outputPerMillion: 5,
            cacheReadPerMillion: 0.25,
            cacheWritePerMillion: 1.25,
          },
        });
        actions.config.setSpendTracking({ window: "60m", dollarLimit: 10 });
        const result = await resolveSlashCommand("/spend");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Spend:${RESET}\n`,
          "- Session: 0 tokens, $0.000\n",
          "- 60m window: $0.000 of $10.000 limit\n",
          "\n",
        ]);
      });

      it("handles /spend command without a dollarLimit", async () => {
        actions.terminal.resetStdout();
        actions.config.setModel("claude-haiku-4-5");
        actions.config.setPricingPerModel({
          "claude-haiku-4-5": {
            inputPerMillion: 1,
            outputPerMillion: 5,
            cacheReadPerMillion: 0.25,
            cacheWritePerMillion: 1.25,
          },
        });
        actions.config.setSpendTracking({ window: "60m" });
        const result = await resolveSlashCommand("/spend");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Spend:${RESET}\n`,
          "- Session: 0 tokens, $0.000\n",
          "- 60m window: $0.000\n",
          "\n",
        ]);
      });

      it("handles /spend command with usage and a spend limit", async () => {
        actions.terminal.resetStdout();
        actions.config.setModel("claude-haiku-4-5");
        actions.config.setPricingPerModel({
          "claude-haiku-4-5": {
            inputPerMillion: 1,
            outputPerMillion: 5,
            cacheReadPerMillion: 0.25,
            cacheWritePerMillion: 1.25,
          },
        });
        actions.usage.setModelUsageForSession({
          "claude-haiku-4-5": [
            {
              inputTokens: 3_000_000,
              outputTokens: 100_000,
              cacheReadTokens: 1_000_000,
              cacheWriteTokens: 0,
              date: 42,
            },
          ],
        });
        actions.usage.setModelUsageForSpendWindow({
          "claude-haiku-4-5": [
            {
              inputTokens: 1_500_000,
              outputTokens: 40_000,
              cacheReadTokens: 500_000,
              cacheWriteTokens: 100_000,
              date: 42,
            },
          ],
        });
        actions.config.setSpendTracking({ window: "60m", dollarLimit: 1234.5 });
        const result = await resolveSlashCommand("/spend");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Spend:${RESET}\n`,
          "- Session: 3,100,000 tokens, $2.750\n",
          "- 60m window: $1.350 of $1,234.500 limit\n",
          "\n",
        ]);
      });

      it("handles /tokens command", async () => {
        actions.terminal.resetStdout();
        actions.config.setModel("test-model");
        actions.config.setContextWindowPerModel({ "test-model": 10_000 });
        const result = await resolveSlashCommand("/tokens");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Token count: 7,082 (70.89% of context window)${RESET}\n`,
          `- Chat messages: 0
- Context files: 0
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,431
- Skill descriptions: 0
`,
          "\n",
        ]);
      });

      it("pages the saved sessions on bare /fork without forking", async () => {
        actions.content.setBatAvailable(true);
        actions.terminal.resetStdout();
        const { spawned } = mockPagerSpawn();
        addSavedSession("saved-session", 1234567890000, {
          messages: [{ role: "user", content: "hello" }],
          summaries: [],
          transcript: [],
        });

        const result = await resolveSlashCommand("/fork");

        assert.strictEqual(result, null);
        assert.deepStrictEqual(spawned, [
          batPagerCmd("/tmp/lasso-test-uuid.txt", "start", "markdown"),
        ]);
        assert.deepStrictEqual(getState().conversation.transcript, []);
      });

      it("handles /fork with a session id", async () => {
        mockSessionId("forked-session");
        addSavedSession("saved-session", 1234567890000, {
          messages: [{ role: "user", content: "hello" }],
          summaries: [],
          transcript: [],
        });
        const result = await resolveSlashCommand("/fork saved-session");
        assert.strictEqual(result, null);
        assert.strictEqual(getState().session.sessionId, "forked-session");
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hello" },
        ]);
        assert.deepStrictEqual(getState().conversation.transcript, []);
      });

      it("prints the session id on /id", async () => {
        actions.terminal.resetStdout();
        const writes = mockStdoutWrites();
        const result = await resolveSlashCommand("/id");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(writes(), [`${GREY}test-uuid${RESET}\n`]);
      });
    });

    describe("reloads config", () => {
      it("skips the before-and-after diff when a before temp file cannot be created", async () => {
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        mockPagerSpawn();
        mock.method(fsDeps, "writeFile", (path: string, content: string) => {
          if (path === "/tmp/lasso-global-before-test-uuid.txt") {
            return Promise.reject(new Error("write failed"));
          }
          return testFs.writeFile(path, content);
        });
        mockReloadDiffs({
          local: "local diff\n",
          applied: "applied diff\n",
          context: "context diff\n",
          skills: "skills diff\n",
          commands: "commands diff\n",
        });
        const writes = mockStdoutWrites();

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `Local config from path: /test-cwd/.lasso/settings.yaml
local diff

Applied config:
applied diff

Agent context:
context diff

Agent skills:
skills diff

Custom slash commands:
commands diff

`,
        );
        assert.deepStrictEqual(writes(), [
          `${RED}‼ Failed to write to a temp file. Error: write failed${RESET}\n`,
          `${GREEN}Initialized in 0.0ms${RESET}\n`,
          "\n",
          `${YELLOW}▲ Warnings:${RESET}\n`,
          `${YELLOW}- A default context window of 128,000 tokens is used because there is no \`contextWindowPerModel\` entry for the current model \`__MISSING__\`${RESET}\n`,
          "\n",
          `${YELLOW}Suppress these warnings via the \`suppressConfigWarnings\` config option${RESET}\n`,
          "\n",
        ]);
      });

      it("unlinks the before temp file when the after temp file cannot be created", async () => {
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        const { unlinked } = mockPagerSpawn();
        mock.method(fsDeps, "writeFile", (path: string, content: string) => {
          if (path === "/tmp/lasso-global-after-test-uuid.txt") {
            return Promise.reject(new Error("write failed"));
          }
          return testFs.writeFile(path, content);
        });
        mockReloadDiffs({
          local: "local diff\n",
          applied: "applied diff\n",
          context: "context diff\n",
          skills: "skills diff\n",
          commands: "commands diff\n",
        });
        const writes = mockStdoutWrites();

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        assert.ok(unlinked.includes("/tmp/lasso-global-before-test-uuid.txt"));
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `Local config from path: /test-cwd/.lasso/settings.yaml
local diff

Applied config:
applied diff

Agent context:
context diff

Agent skills:
skills diff

Custom slash commands:
commands diff

`,
        );
        assert.deepStrictEqual(writes(), [
          `${GREEN}Initialized in 0.0ms${RESET}\n`,
          `${RED}‼ Failed to write to a temp file. Error: write failed${RESET}\n`,
          "\n",
          `${YELLOW}▲ Warnings:${RESET}\n`,
          `${YELLOW}- A default context window of 128,000 tokens is used because there is no \`contextWindowPerModel\` entry for the current model \`__MISSING__\`${RESET}\n`,
          "\n",
          `${YELLOW}Suppress these warnings via the \`suppressConfigWarnings\` config option${RESET}\n`,
          "\n",
        ]);
      });

      it("re-reads skill globs on reload", async () => {
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/skip/SKILL.md",
          "/test-cwd/.lasso/skills/keep/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/skip/SKILL.md",
          `---
name: skip
description: Skipped
---
`,
        );
        testFs._files.set(
          "/test-cwd/.lasso/skills/keep/SKILL.md",
          `---
name: keep
description: Kept
---
`,
        );
        const config = {
          model: "gpt-4",
          baseURL: "https://api.example.com",
          contextWindowPerModel: { "gpt-4": 100_000 },
        };
        testFs._files.set(getGlobalConfigPath(), JSON.stringify(config));
        await initState({ argv: [] });
        assert.deepStrictEqual(
          getState().content.skills.map((skill) => skill.name),
          ["skip", "keep"],
        );

        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...config,
            skillGlobs: { exclude: ["**/.lasso/skills/skip/SKILL.md"] },
          }),
        );
        mockReloadDiffs({});
        await resolveSlashCommand("/reload");

        assert.deepStrictEqual(
          getState().content.skills.map((skill) => skill.name),
          ["keep"],
        );
      });

      it("re-reads context globs on reload", async () => {
        testFs._files.set("/test-cwd/docs/AGENTS.md", "docs guidance");
        testFs._globResults.set("/test-cwd/docs/**/AGENTS.md", [
          "/test-cwd/docs/AGENTS.md",
        ]);
        const config = {
          model: "gpt-4",
          baseURL: "https://api.example.com",
          contextWindowPerModel: { "gpt-4": 100_000 },
        };
        testFs._files.set(getGlobalConfigPath(), JSON.stringify(config));
        await initState({ argv: [] });
        assert.deepStrictEqual(getState().content.contextEntries, []);

        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...config,
            contextFileGlobs: { include: ["docs/**/AGENTS.md"] },
          }),
        );
        mockReloadDiffs({});
        await resolveSlashCommand("/reload");

        assert.deepStrictEqual(getState().content.contextEntries, [
          {
            filePath: "/test-cwd/docs/AGENTS.md",
            content: "docs guidance",
            source: "glob",
          },
        ]);
        getWrites = mockStdoutWrites();
        printTokens();
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${BLUE}Token count: 7,088 (7.119% of context window)${RESET}\n`,
          `- Chat messages: 0
- Context files: 4
  - Context globs: 4
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,433
- Skill descriptions: 0
`,
          "\n",
        ]);
      });

      it("re-probes bat on reload, dropping the warning once bat appears and raising it when it vanishes", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "gpt-4",
            baseURL: "https://api.example.com",
            contextWindowPerModel: { "gpt-4": 100_000 },
          }),
        );
        mockExecaCalls([{ error: new Error("bat: command not found") }]);
        await initState({ argv: [] });
        assert.deepStrictEqual(getBatState(), {
          batAvailable: false,
          configWarningMessages: [
            "`bat` is not available; consider installing it to properly render markdown responses",
          ],
        });

        mockReloadDiffs({});
        mockBatProbes([
          { stdout: "bat 0.24.0\n" },
          { error: new Error("bat: command not found") },
        ]);
        await resolveSlashCommand("/reload");
        assert.deepStrictEqual(getBatState(), {
          batAvailable: true,
          configWarningMessages: [],
        });

        await resolveSlashCommand("/reload");
        assert.deepStrictEqual(getBatState(), {
          batAvailable: false,
          configWarningMessages: [
            "`bat` is not available; consider installing it to properly render markdown responses",
          ],
        });
      });

      it("prints the missing bat warning on a reload that produces no diff", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "gpt-4",
            baseURL: "https://api.example.com",
            contextWindowPerModel: { "gpt-4": 100_000 },
          }),
        );
        mockReloadDiffs({});
        mockBatProbes([{ error: new Error("bat: command not found") }]);
        const writes = mockStdoutWrites();

        await resolveSlashCommand("/reload");

        assert.deepStrictEqual(writes(), [
          `${GREEN}Initialized in 0.0ms${RESET}\n`,
          `${PURPLE}⚗ No diff from reload${RESET}\n`,
          "\n",
          `${YELLOW}▲ Warnings:${RESET}\n`,
          `${YELLOW}- \`bat\` is not available; consider installing it to properly render markdown responses${RESET}\n`,
          "\n",
          `${YELLOW}Suppress these warnings via the \`suppressConfigWarnings\` config option${RESET}\n`,
          "\n",
        ]);
      });

      it("warns on large input overhead when reload produces no diff", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "gpt-4",
            baseURL: "https://api.example.com",
            contextWindowPerModel: { "gpt-4": 100_000 },
          }),
        );
        testFs._dirs.add(getGlobalContextDir());
        testFs._files.set(
          `${getGlobalContextDir()}/AGENTS.md`,
          "s".repeat(210_000),
        );
        mockReloadDiffs({});

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        const writes = getWrites();
        const noDiffIndex = writes.indexOf(
          `${PURPLE}⚗ No diff from reload${RESET}\n`,
        );
        assert(noDiffIndex !== -1);
        const warningWrite = writes[noDiffIndex + 1];
        assert.strictEqual(warningWrite, getContextOverheadWarning("77.12%"));
      });

      it("warns when a reloaded config leaves little room for input overhead", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "gpt-4",
            baseURL: "https://api.example.com",
            contextWindowPerModel: { "gpt-4": 100_000 },
          }),
        );
        testFs._dirs.add(getGlobalContextDir());
        testFs._files.set(
          `${getGlobalContextDir()}/AGENTS.md`,
          "s".repeat(210_000),
        );
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        mockPagerSpawn();
        mockReloadDiffs({
          global: "global diff\n",
          local: "local diff\n",
          applied: "applied diff\n",
          context: "context diff\n",
          skills: "skills diff\n",
          commands: "commands diff\n",
        });

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `Global config from path: /fake-home/.config/lasso/settings.yaml
global diff

Local config from path: /test-cwd/.lasso/settings.yaml
local diff

Applied config:
applied diff

Agent context:
context diff

Agent skills:
skills diff

Custom slash commands:
commands diff

`,
        );
        assert.notStrictEqual(
          getWrites().indexOf(getContextOverheadWarning("77.12%")),
          -1,
        );
      });

      it("cleans up reload temp files when a diff fails", async () => {
        mockReloadDiffs(
          {},
          { error: fakeExecaError({ message: "fatal", exitCode: 128 }) },
        );
        const writes = mockStdoutWrites();

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        assert.deepStrictEqual(writes(), [
          `${GREEN}Initialized in 0.0ms${RESET}\n`,
          `${RED}‼ An error occurred when getting the diff: fatal${RESET}\n`,
        ]);
        assert.deepStrictEqual(
          [...testFs._files.keys()].filter((path) =>
            path.startsWith("/tmp/lasso-"),
          ),
          [],
        );
      });

      it("only includes nonempty config diffs", async () => {
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");
        mockPagerSpawn();
        mockReloadDiffs({ local: "local diff\n" });

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `Local config from path: /test-cwd/.lasso/settings.yaml
local diff

`,
        );
      });

      it("snapshots config, context, and skills around reload", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "gpt-4",
            baseURL: "https://api.example.com",
            slashCommandGlobs: { include: [], exclude: [] },
            contextFileGlobs: { include: [], exclude: [] },
            skillGlobs: { include: [], exclude: [] },
          }),
        );
        testFs._dirs.add(getGlobalContextDir());
        testFs._files.set(`${getGlobalContextDir()}/AGENTS.md`, "hello");
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/my-skill/SKILL.md",
        ]);
        testFs._files.set(
          "/fake-home/.config/lasso/skills/my-skill/SKILL.md",
          `---
name: my-skill
description: A test skill
---
# Body`,
        );
        testFs._globResults.set("/test-cwd/.lasso/commands/**/*.md", [
          "/test-cwd/.lasso/commands/custom.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/commands/custom.md",
          "custom command content",
        );

        const { snapshots, getSnapshot } = mockReloadSnapshots({
          global: "diff",
          local: "diff",
          applied: "diff",
          context: "diff",
          skills: "diff",
          commands: "diff",
        });

        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");

        const result = await resolveSlashCommand("/reload");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(
          [...snapshots.keys()],
          [
            "global",
            "local",
            "applied",
            "mcp",
            "context",
            "skills",
            "commands",
          ],
        );
        assert.strictEqual(
          getSnapshot("applied"),
          `\`\`\`json
${JSON.stringify(getState().config, null, 2)}
\`\`\``,
        );
        assert.strictEqual(
          getSnapshot("context"),
          `# [lasso] AGENTS.md context files

## Path: /fake-home/.config/lasso/context/AGENTS.md

hello
`,
        );
        assert.strictEqual(
          getSnapshot("global"),
          `\`\`\`yaml
{"model":"gpt-4","baseURL":"https://api.example.com","slashCommandGlobs":{"include":[],"exclude":[]},"contextFileGlobs":{"include":[],"exclude":[]},"skillGlobs":{"include":[],"exclude":[]}}
\`\`\``,
        );
        assert.strictEqual(
          getSnapshot("local"),
          `\`\`\`yaml
{}
\`\`\``,
        );
      });

      it("snapshots the mcp servers and the tools they supply", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "gpt-4",
            mcps: { first: { type: "http", url: "not-a-url" } },
          }),
        );
        mockMcpClients(
          makeFakeMcpClient({
            tools: () =>
              Promise.resolve(
                makeFakeMcpToolSet({
                  zulu_tool: {
                    description: "does the last thing",
                    inputSchema: { type: "object" },
                  },
                  alpha_tool: {
                    description: "does the first thing",
                    inputSchema: { type: "object" },
                  },
                }),
              ),
          }),
        );
        const { getSnapshot } = mockReloadSnapshots({ mcp: "diff" });
        testProcessEnv._set("LASSO_PAGER", "cat __FILE__");

        const result = await resolveSlashCommand("/reload");

        assert.strictEqual(result, null);
        assert.strictEqual(
          getSnapshot("mcp"),
          `### first

#### alpha_tool__first
\`\`\`json
{
  "description": "does the first thing",
  "inputSchema": {
    "type": "object"
  }
}
\`\`\`

#### zulu_tool__first
\`\`\`json
{
  "description": "does the last thing",
  "inputSchema": {
    "type": "object"
  }
}
\`\`\``,
        );
      });
    });

    describe("custom and unknown commands", () => {
      it("handles custom slash command successfully", async () => {
        actions.content.setSlashCommands([
          {
            name: "custom",
            filePath: "/test-cwd/.lasso/commands/custom.md",
            content: "custom command content",
          },
        ]);
        const result = await resolveSlashCommand("/custom");
        assert.strictEqual(result, "custom command content");
        assert.deepStrictEqual(getWrites(), [
          `${PURPLE}⚗ ${BOLD}Executing command${BOLD_RESET}:${RESET}`,
          `${GREY} /custom${RESET}\n`,
        ]);
      });

      it("prefers a custom slash command over a same-named skill", async () => {
        actions.content.setSlashCommands([
          {
            name: "analyze",
            filePath: "/test-cwd/.lasso/commands/analyze.md",
            content: "custom command content",
          },
        ]);
        actions.content.setSkills([
          {
            name: "analyze",
            description: "Analyze a task",
            dir: "/skills/analyze",
            content: "Analyze carefully.",
            source: "local",
          },
        ]);
        const result = await resolveSlashCommand("/analyze");
        assert.strictEqual(result, "custom command content");
        assert.deepStrictEqual(getWrites(), [
          `${PURPLE}⚗ ${BOLD}Executing command${BOLD_RESET}:${RESET}`,
          `${GREY} /analyze${RESET}\n`,
        ]);
      });

      it("appends context after custom slash command content", async () => {
        actions.content.setSlashCommands([
          {
            name: "custom",
            filePath: "/test-cwd/.lasso/commands/custom.md",
            content: "custom command content",
          },
        ]);
        const result = await resolveSlashCommand("/custom some task");
        assert.strictEqual(
          result,
          `# [lasso] Follow the instructions below along with the provided context:

## [lasso] Context
some task

## [lasso] Instructions
custom command content`,
        );
      });

      it("trims leading whitespace and preserves internal spacing in custom slash command context", async () => {
        actions.content.setSlashCommands([
          {
            name: "custom",
            filePath: "/test-cwd/.lasso/commands/custom.md",
            content: "custom command content",
          },
        ]);
        const result = await resolveSlashCommand("/custom   some   task");
        assert.strictEqual(
          result,
          `# [lasso] Follow the instructions below along with the provided context:

## [lasso] Context
some   task

## [lasso] Instructions
custom command content`,
        );
      });

      it("matches custom command with only trailing whitespace", async () => {
        actions.content.setSlashCommands([
          {
            name: "custom",
            filePath: "/test-cwd/.lasso/commands/custom.md",
            content: "custom command content",
          },
        ]);
        const result = await resolveSlashCommand("/custom   ");
        assert.strictEqual(result, "custom command content");
      });

      it("executes a skill slash command with a skill-specific status", async () => {
        actions.content.setSkills([
          {
            name: "analyze",
            description: "Analyze a task",
            dir: "/skills/analyze",
            content: "Analyze carefully.",
            source: "local",
          },
        ]);
        const result = await resolveSlashCommand("/analyze");
        assert.strictEqual(result, "Analyze carefully.");
        assert.deepStrictEqual(getWrites(), [
          `${PURPLE}⚗ ${BOLD}Executing skill${BOLD_RESET}:${RESET}`,
          `${GREY} /analyze${RESET}\n`,
        ]);
      });

      it("appends command context after skill metadata", async () => {
        actions.content.setSkills([
          {
            name: "analyze",
            description: "Analyze a task",
            dir: "/skills/analyze",
            content: "Analyze carefully.",
            source: "local",
          },
        ]);
        const result = await resolveSlashCommand("/analyze  some   task");
        assert.strictEqual(
          result,
          `# [lasso] Follow the skill below along with the provided context:

## [lasso] Skill metadata
- name: analyze
- dir: /skills/analyze
- description: Analyze a task

## [lasso] Context
some   task

## [lasso] Skill
Analyze carefully.`,
        );
      });

      it("does not execute context file skills as slash commands", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.content.setSkills([
          {
            name: "__lasso-context-for-project",
            description: "Context relevant for project",
            dir: "/project",
            content: "Project context",
            source: "local",
          },
        ]);
        const result = await resolveSlashCommand(
          "/__lasso-context-for-project",
        );
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), []);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
      });

      it("handles unknown slash command", async () => {
        const { spawned } = mockPagerSpawn();
        testProcessEnv._set("LASSO_PAGER", "nano __FILE__");
        actions.content.setSlashCommands([
          {
            name: "known",
            filePath: "/test-cwd/.lasso/commands/known.md",
            content: "known content",
          },
        ]);
        actions.content.setSkills([
          {
            name: "test-skill",
            description: "A test skill",
            dir: "/skills/test-skill",
            content: "skill content",
            source: "local",
          },
        ]);
        actions.terminal.resetStdout();
        const result = await resolveSlashCommand("/unknown");
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getWrites(), []);
        assert.strictEqual(spawned[0], "nano /tmp/lasso-test-uuid.txt");
        assert.strictEqual(
          testFs._files.get("/tmp/lasso-test-uuid.txt"),
          `# Invalid command: \`/unknown\`

## Available commands

- /edit
- /editpage
- /history
- /mail
- /new
- /paste
- /skills
- /context
- /commands
- /keymaps
- /spend
- /tokens
- /id
- /fork
- /config
- /reload
- /initlocal
- /initglobal
- /lastresponse
- /lastmessage
- /repeat
- /lastdiff
- /summaries
- /tools
- /record
- /mcps
- /sessions
- /processes
- /subagents
- /steer
- /test-cwd/.lasso/commands/known.md _(4 tokens)_

## Available skills

- test-skill _(4-4 tokens)_

`,
        );
      });
    });
  });

  describe("recordAndTranscribeInput", () => {
    beforeEach(() => {
      actions.terminal.setRl(makeFakeRl({ line: "" }));
    });

    it("returns the result and sets the record process abort controller", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording({ chunk: "wav pcm bytes" });
      const { transcribeCalls } = mockTranscription("hello from the mic");
      let questionSawController = false;
      actions.terminal.setRl(
        makeFakeRl({
          question: () => {
            questionSawController =
              getState().abortControllers.recordProcess !== null;
            return Promise.resolve("");
          },
        }),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(
        result,
        "[Message transcribed; may contain errors] hello from the mic",
      );
      assert.strictEqual(questionSawController, true);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
      assert.ok(transcribeCalls[0] !== undefined);
      assert.deepStrictEqual(
        transcribeCalls[0].audio,
        Buffer.from("wav pcm bytes"),
      );
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${PURPLE}⚗ Transcribing…${RESET}\n`,
        `${BLUE}Transcribed: ${RESET}`,
        "hello from the mic\n",
      ]);
    });

    it("uses the recorder path stored in state", async () => {
      actions.terminal.setTempFilePaths({
        editor: "/tmp/editor-state.txt",
        recorder: "/tmp/recorder-state.wav",
        pager: "/tmp/pager-state.txt",
      });
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      const recording = mockRecording();
      mockTranscription("transcribed");
      actions.terminal.setRl(
        makeFakeRl({ question: () => Promise.resolve("") }),
      );

      await recordAndTranscribeInput();

      assert.strictEqual(
        recording.spawnCalls[0]?.args.at(-1),
        "/tmp/recorder-state.wav",
      );
    });

    it("removes the wav temp file after a successful transcription", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      mockTranscription("hello from the mic");
      testFs._files.set("/tmp/lasso-test-uuid.wav", "wav recording bytes");
      const result = await recordAndTranscribeInput();
      assert.strictEqual(
        result,
        "[Message transcribed; may contain errors] hello from the mic",
      );
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null and prints a warning without transcription configuration", async () => {
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ Warning! You're missing required configuration options for /record.
- Set the \`LASSO_TRANSCRIPTION_API_KEY\` environment variable, e.g. \`export LASSO_TRANSCRIPTION_API_KEY=...\`
- Set \`transcriptionSdkProvider\` in your config file (\`openai\` or \`google\`)
- Set \`transcriptionModel\` in your config file${RESET}
`,
      ]);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
    });

    it("names the configured transcription api key variable in the warning", async () => {
      actions.config.setTranscriptionApiKeyEnv("CUSTOM_TRANSCRIPTION_KEY");
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ Warning! You're missing required configuration options for /record.
- Set the \`CUSTOM_TRANSCRIPTION_KEY\` environment variable, e.g. \`export CUSTOM_TRANSCRIPTION_KEY=...\`
- Set \`transcriptionSdkProvider\` in your config file (\`openai\` or \`google\`)
- Set \`transcriptionModel\` in your config file${RESET}\n`,
      ]);
    });

    it("prints the configuration warning while stdout is muted", async () => {
      actions.terminal.resetStdout();
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      const result = await recordAndTranscribeInput();
      actions.terminal.setIsNonBlockingProcessOngoing(false);
      assert.strictEqual(result, null);
      assert.deepStrictEqual(
        getState().terminal.bufferedStdoutWhileEditorOpen,
        "",
      );
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null without prompting when the recording process fails to spawn", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording({ spawnError: new Error("spawn sox ENOENT") });
      const { transcribeCalls } = mockTranscription("hello from the mic");
      let questionCalls = 0;
      actions.terminal.setRl(
        makeFakeRl({
          question: () => {
            questionCalls += 1;
            return Promise.resolve("");
          },
        }),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.strictEqual(questionCalls, 0);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Recording failed: spawn sox ENOENT${RESET}\n`,
      ]);
      assert.strictEqual(transcribeCalls.length, 0);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null and prints an error when the stop-recording question rejects", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      mockTranscription("hello from the mic");
      actions.terminal.setRl(
        makeFakeRl({
          question: () => Promise.reject(new Error("boom")),
        }),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${RED}‼ Error while prompting the user to stop recording: boom${RESET}\n`,
      ]);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null without an error when the stop-recording question is aborted", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      mockTranscription("hello from the mic");
      actions.terminal.setRl(
        makeFakeRl({
          question: () => Promise.reject(makeAbortError("aborted")),
        }),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${YELLOW}▲ Cancelled${RESET}\n`,
      ]);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null and prints an error when reading the recorded temp file fails", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      const { transcribeCalls } = mockTranscription("hello from the mic");
      mock.method(fsDeps, "readFile", () =>
        Promise.reject(makeErrnoError("ENOENT", "ENOENT: no such file")),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${RED}‼ Error while reading the temp file that was recorded to: ENOENT: no such file${RESET}\n`,
      ]);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
      assert.strictEqual(transcribeCalls.length, 0);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("writes the banner directly when stdout is muted", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      actions.terminal.setRl(
        makeFakeRl({
          question: () => Promise.reject(makeAbortError("aborted")),
        }),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      actions.terminal.setIsNonBlockingProcessOngoing(false);
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
      ]);
      assert.strictEqual(
        getState().terminal.bufferedStdoutWhileEditorOpen,
        `${YELLOW}▲ Cancelled${RESET}\n`,
      );
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null and prints an error when transcription fails", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      testFs._files.set("/tmp/lasso-test-uuid.wav", "wav recording bytes");
      mock.method(aiDeps, "transcribe", () =>
        Promise.reject(new Error("bad audio")),
      );
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${PURPLE}⚗ Transcribing…${RESET}\n`,
        `${RED}‼ Error while transcribing: bad audio${RESET}\n`,
      ]);
      assert.strictEqual(getState().abortControllers.recordProcess, null);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("returns null and prints an error when the transcription is empty", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      mockTranscription("");
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${PURPLE}⚗ Transcribing…${RESET}\n`,
        `${RED}‼ Empty transcription result${RESET}\n`,
      ]);
    });

    it("aborts the transcription when the transcription is aborted", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      testFs._files.set("/tmp/lasso-test-uuid.wav", "wav recording bytes");
      let transcribeSignal: AbortSignal | undefined;
      mock.method(
        aiDeps,
        "transcribe",
        (args: { abortSignal?: AbortSignal }) => {
          transcribeSignal = args.abortSignal;
          return new Promise((_, reject) => {
            args.abortSignal?.addEventListener("abort", () =>
              reject(makeAbortError("aborted")),
            );
          });
        },
      );
      actions.terminal.resetStdout();
      const resultPromise = recordAndTranscribeInput();
      while (getState().abortControllers.transcription === null) {
        await sleep(10);
      }
      const controller = getState().abortControllers.transcription;
      assert(controller !== null);
      controller.abort();
      const result = await resultPromise;
      assert.strictEqual(result, null);
      assert.strictEqual(transcribeSignal?.aborted, true);
      assert.strictEqual(getState().abortControllers.transcription, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${PURPLE}⚗ Transcribing…${RESET}\n`,
      ]);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("shows the transcription error directly when stdout is muted and not typed", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      testFs._files.set("/tmp/lasso-test-uuid.wav", "wav recording bytes");
      mock.method(aiDeps, "transcribe", () =>
        Promise.reject(new Error("bad audio")),
      );
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput();
      actions.terminal.setIsNonBlockingProcessOngoing(false);
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}⏺${RESET} Press enter to stop recording \n`,
        `${PURPLE}⚗ Transcribing…${RESET}\n`,
        `${RED}‼ Error while transcribing: bad audio${RESET}\n`,
      ]);
      assert.deepStrictEqual(
        getState().terminal.bufferedStdoutWhileEditorOpen,
        "",
      );
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });

    it("buffers the transcription error when stdout is muted and typed", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      mockRecording();
      testFs._files.set("/tmp/lasso-test-uuid.wav", "wav recording bytes");
      mock.method(aiDeps, "transcribe", () =>
        Promise.reject(new Error("bad audio")),
      );
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      actions.terminal.resetStdout();
      const result = await recordAndTranscribeInput({ isTyped: true });
      actions.terminal.setIsNonBlockingProcessOngoing(false);
      assert.strictEqual(result, null);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(
        getState().terminal.bufferedStdoutWhileEditorOpen,
        `${PURPLE}⚗ Transcribing…${RESET}\n${RED}‼ Error while transcribing: bad audio${RESET}\n`,
      );
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.wav"), false);
    });
  });

  describe("mutedStdout", () => {
    it("passes output through normally", () => {
      mutedStdout.write("echo chars");
      assert.deepStrictEqual(getWrites(), [Buffer.from("echo chars")]);
    });

    it("drops output while a non-blocking process is ongoing", () => {
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      actions.terminal.resetStdout();
      mutedStdout.write("echo chars");
      assert.deepStrictEqual(getWrites(), []);
    });
  });

  describe("shouldMuteStdout", () => {
    it("is false initially", () => {
      assert.strictEqual(shouldMuteStdout(), false);
    });

    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while the loading state spinner is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      assert.strictEqual(shouldMuteStdout(), true);
    });
    it("is true while a non-blocking process is ongoing", () => {
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      assert.strictEqual(shouldMuteStdout(), true);
    });
  });

  describe("recordInput", () => {
    it("spawns sox with the wav mono 16-bit output config writing to the temp file", () => {
      actions.abortControllers.setRecordProcess(new AbortController());
      const { spawnCalls } = mockRecording();
      recordInput("/tmp/lasso-test-uuid.wav");
      assert.strictEqual(spawnCalls.length, 1);
      assert.ok(spawnCalls[0] !== undefined);
      assert.strictEqual(spawnCalls[0].file, "sox");
      assert.deepStrictEqual(spawnCalls[0].args, [
        "-d",
        "-t",
        "wav",
        "-r",
        "16000",
        "-c",
        "1",
        "-b",
        "16",
        "/tmp/lasso-test-uuid.wav",
      ]);
      assert.deepStrictEqual(spawnCalls[0].options, {
        stdio: ["ignore", "pipe", "ignore"],
        reject: false,
      });
    });

    it("resolves recordingFinished with the SIGINT result on stop", async () => {
      actions.abortControllers.setRecordProcess(new AbortController());
      const { killSignals } = mockRecording();
      const { stop, recordingFinished } = recordInput(
        "/tmp/lasso-test-uuid.wav",
      );
      stop();
      assert.deepStrictEqual(killSignals, ["SIGINT"]);
      assert.deepStrictEqual(await recordingFinished, {
        failed: true,
        exitCode: undefined,
        signal: "SIGINT",
      });
    });

    it("kills the recording process when the record process is aborted", () => {
      const controller = new AbortController();
      actions.abortControllers.setRecordProcess(controller);
      const { killSignals } = mockRecording();
      recordInput("/tmp/lasso-test-uuid.wav");
      controller.abort();
      assert.deepStrictEqual(killSignals, ["SIGINT"]);
    });

    it("resolves recordingReady when the recording process spawns", async () => {
      actions.abortControllers.setRecordProcess(new AbortController());
      mockRecording();
      const { recordingReady } = recordInput("/tmp/lasso-test-uuid.wav");
      assert.deepStrictEqual(await recordingReady, []);
    });

    it("rejects recordingReady when the recording process fails to spawn", async () => {
      actions.abortControllers.setRecordProcess(new AbortController());
      mockRecording({ spawnError: new Error("spawn sox ENOENT") });
      const { recordingFinished, recordingReady } = recordInput(
        "/tmp/lasso-test-uuid.wav",
      );
      await assert.rejects(recordingReady, { message: "spawn sox ENOENT" });
      assert.deepStrictEqual(await recordingFinished, {
        failed: true,
        exitCode: undefined,
      });
    });
  });

  describe("transcribeInput", () => {
    it("sends the audio to the transcription model and returns the text", async () => {
      actions.config.setTranscriptionSdkProvider("openai");
      actions.config.setTranscriptionModel("gpt-4o-transcribe");
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "key");
      const controller = new AbortController();
      actions.abortControllers.setTranscription(controller);
      const audio = Buffer.from("recording");
      const { transcribeCalls } = mockTranscription("hi");
      const result = await transcribeInput(audio);
      assert.deepStrictEqual(result, { ok: true, value: "hi" });
      assert.ok(transcribeCalls[0] !== undefined);
      assert.strictEqual(transcribeCalls[0].audio, audio);
      assert.strictEqual(transcribeCalls[0].abortSignal, controller.signal);
      assert.ok(transcribeCalls[0].model !== undefined);
      actions.abortControllers.setTranscription(null);
    });
  });
});

describe("getStrFromAssistantContent", () => {
  it("returns string content unchanged", () => {
    assert.equal(getStrFromAssistantContent("response"), "response");
  });

  it("joins text content and excludes non-text content", () => {
    assert.equal(
      getStrFromAssistantContent([
        { type: "text", text: "first" },
        { type: "reasoning", text: "hidden reasoning" },
        {
          type: "tool-call",
          toolCallId: "call-1",
          toolName: "tool",
          input: {},
        },
        { type: "text", text: "second" },
      ]),
      `first


second`,
    );
  });

  it("retuns empty strings for unrecognised content types at runtime", () => {
    assert.equal(getStrFromAssistantContent([{ type: "wat" } as never]), "");
  });

  it("excludes tool-result and tool-approval-request content", () => {
    assert.equal(
      getStrFromAssistantContent([
        {
          type: "tool-result",
          toolCallId: "call-1",
          toolName: "tool",
          output: { type: "text", value: "result" },
        },
        {
          type: "tool-approval-request",
          toolCallId: "call-2",
          approvalId: "approval-1",
        },
        { type: "text", text: "after tools" },
      ]),
      `

after tools`,
    );
  });
});
