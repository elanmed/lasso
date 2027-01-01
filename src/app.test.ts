import { describe, it, beforeEach, afterEach, mock } from "node:test";
import readline from "node:readline/promises";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import assert from "node:assert/strict";
import { stringifyTools } from "./tools.ts";
import { getToolsContentStr } from "./tokens.ts";
import {
  handOffTerminal,
  isLoadingStateActive,
  isStdinGated,
  mutedStdout,
  startLoadingState,
} from "./handoff.ts";
import {
  cancelPendingQuestionForEditor,
  cancelPendingQuestionForMail,
  initSigInt,
  initStdout,
  newCommand,
  spawnAndReadEditorContent,
} from "./commands.ts";
import { actions, getState } from "./state.ts";
import { armDing } from "./ding.ts";
import { parseFrontMatter } from "./utils.ts";
import { sendMail } from "./mail.ts";
import { registerSession } from "./sessions.ts";
import { insertSessionHistoryMessages, loadSessionHistory } from "./storage.ts";
import { getGlobalContextDir, getGlobalConfigPath } from "./paths.ts";
import {
  getContextFilesStr,
  getContextEntries,
  getSkillsStr,
  getSkills,
  getSkillJSON,
  getPrettyApiDuration,
  initBatAvailable,
  initState,
  initStateRepeatable,
  parseInputFromEditor,
  resolveNextInput,
  executeUserInput,
  createGatedStdinInput,
  createReadline,
  pollUntilHandoffEnds,
  type NextInput,
} from "./app.ts";
import {
  flushPromises,
  setupTestContext,
  testFs,
  mockStdoutWrites,
  BLUE,
  RESET,
  GREEN,
  YELLOW,
  GREY,
  BOLD,
  BOLD_RESET,
  makeFakeRl,
  makeAbortError,
  mockSessionId,
  RED,
  mockSetInterval,
  mockClearInterval,
  mockSetTimeout,
  fireTimeout,
  makeErrnoError,
  testProcessEnv,
  mockProcessExit,
  testConfig,
  mockEditorSpawn,
  mockEditorInPane,
  mockTmuxCalls,
  setHeldEditorPane,
  setInsideTmux,
  fakeExecaError,
  fakeExecaSubprocess,
  getBatState,
  mockExecaCalls,
  setupKeypressTests,
  mockStdinPauseResume,
} from "./test-helpers.ts";
import { execaDeps, fsDeps, processDeps } from "./deps.ts";

function addSavedSessionRows(sessionId: string, startedAt: number) {
  insertSessionHistoryMessages({
    sessionId,
    startedAt,
    messages: [],
    transcript: [],
  });
}

function getTestRl() {
  const rl = getState().terminal.rl;
  assert(rl !== null);
  return rl;
}

function mockStdoutOn() {
  let resizeListener: (() => void) | undefined;
  const onEvents: string[] = [];
  mock.method(
    processDeps.stdout,
    "on",
    (event: string, listener: () => void) => {
      onEvents.push(event);
      if (event === "resize") resizeListener = listener;
    },
  );
  return {
    onEvents,
    emitResize: () => {
      assert(resizeListener !== undefined);
      resizeListener();
    },
  };
}

function makeSlashCommand(name = "cwd") {
  return {
    name,
    filePath: `/test/.lasso/commands/${name}.md`,
    content: name,
  };
}

function makeTerminalRl() {
  const input = new PassThrough();
  const rl = readline.createInterface({
    input,
    output: mutedStdout,
    terminal: true,
  });
  actions.terminal.setRl(rl);
  return { rl, input };
}

function makeGatedTerminalRl(source: PassThrough) {
  return readline.createInterface({
    input: createGatedStdinInput(source),
    output: mutedStdout,
    terminal: true,
  });
}

function mockAbortableQuestion(answersAfterFirstCall: (string | Error)[] = []) {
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

function mockGitLsFilesRejection() {
  mock.method(
    fsDeps,
    "gitLsFiles",
    () => Promise.reject(new Error("git failed")) as unknown as string[],
  );
}

function mockReadlineQuestionResults(results: (string | Error)[]) {
  let resultIdx = 0;
  return mock.method(getTestRl(), "question", () => {
    const result = results[resultIdx];
    resultIdx = resultIdx + 1;
    assert(result !== undefined);
    if (result instanceof Error) return Promise.reject(result);
    return Promise.resolve(result);
  });
}

function mockUserInputSpawn({
  autoExit = true,
  spawnError,
}: { autoExit?: boolean; spawnError?: Error } = {}) {
  const spawned: string[] = [];
  const spawnArgs: string[][] = [];
  const spawnOptions: unknown[] = [];
  let settle: (result: object) => void = () => undefined;
  mock.method(execaDeps, "execa", ((
    cmd: string,
    args: readonly string[],
    options: unknown,
  ) => {
    spawned.push(cmd);
    spawnArgs.push([...args]);
    spawnOptions.push(options);
    if (spawnError !== undefined) {
      return fakeExecaSubprocess({
        result: fakeExecaError({ message: spawnError.message }),
      });
    }
    const result = new Promise<object>((resolve) => {
      settle = resolve;
    });
    if (autoExit) queueMicrotask(() => settle({ failed: false }));
    return fakeExecaSubprocess({ result });
  }) as never);
  return {
    spawned,
    spawnArgs,
    spawnOptions,
    settle: (result: object) => settle(result),
  };
}

function pollNow(callbacks: (() => void)[]) {
  const poll = callbacks[0];
  assert(poll !== undefined);
  poll();
}

function setupMailWait() {
  const callbacks = mockSetInterval();
  mockClearInterval(callbacks);
  const { rl, input } = makeTerminalRl();
  return { rl, input, callbacks };
}

function setupSigIntPrompt(answersAfterFirstCall: (string | Error)[] = []) {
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

function startDeferredHandoff() {
  let resolveHandoff: () => void = () => undefined;
  const handoff = handOffTerminal(
    () =>
      new Promise<void>((resolve) => {
        resolveHandoff = resolve;
      }),
    "keep-open",
  );
  return { handoff, endHandoff: () => resolveHandoff() };
}

function withDeadline<T>(promise: Promise<T>, fallback: T, ms: number) {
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

const stillWaiting: NextInput = { type: "none" };

describe("context", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("getContextFilesStr", () => {
    it("returns empty string when no AGENTS.md files found", async () => {
      const result = getContextFilesStr(await getContextEntries());
      assert.equal(result, "");
    });

    it("returns formatted content for single file", async () => {
      testFs._globResults.set("/test-cwd/**/AGENTS.md", [
        "/test-cwd/AGENTS.md",
      ]);
      testFs._files.set("/test-cwd/AGENTS.md", "# Agent Instructions");
      const result = getContextFilesStr(await getContextEntries());
      assert.equal(
        result,
        `# [lasso] AGENTS.md context files

## Path: /test-cwd/AGENTS.md

# Agent Instructions
`,
      );
    });

    it("returns formatted content for multiple files", async () => {
      testFs._dirs.add(getGlobalContextDir());
      testFs._files.set("/test-cwd/AGENTS.md", "Root content");
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "Global content",
      );
      const result = getContextFilesStr(await getContextEntries());
      assert.equal(
        result,
        `# [lasso] AGENTS.md context files

## Path: /test-cwd/AGENTS.md

Root content


## Path: /fake-home/.config/lasso/context/AGENTS.md

Global content
`,
      );
    });

    it("skips files that fail to read", async () => {
      testFs._dirs.add(getGlobalContextDir());
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "Global content",
      );
      const result = getContextFilesStr(await getContextEntries());
      assert.equal(
        result,
        `# [lasso] AGENTS.md context files

## Path: /fake-home/.config/lasso/context/AGENTS.md

Global content
`,
      );
    });

    it("prints the error and skips files whose existence cannot be checked", async () => {
      testFs._dirs.add(getGlobalContextDir());
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "Global content",
      );
      const realExistsSync = fsDeps.existsSync;
      mock.method(fsDeps, "existsSync", (path: string) => {
        if (path === "/fake-home/.config/lasso/context/AGENTS.md") {
          throw makeErrnoError("EACCES");
        }
        return realExistsSync(path);
      });
      const writes = mockStdoutWrites();

      assert.deepStrictEqual(await getContextEntries(), []);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to check if /fake-home/.config/lasso/context/AGENTS.md exists. Error: EACCES${RESET}\n`,
      ]);
    });

    it("includes global agents dir files", async () => {
      testFs._dirs.add(getGlobalContextDir());
      testFs._globResults.set("/fake-home/.config/lasso/context/**/AGENTS.md", [
        "/fake-home/.config/lasso/context/AGENTS.md",
      ]);
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "global content",
      );
      const result = getContextFilesStr(await getContextEntries());
      assert.equal(
        result,
        `# [lasso] AGENTS.md context files

## Path: /fake-home/.config/lasso/context/AGENTS.md

global content
`,
      );
    });

    it("combines cwd and global agents dir files", async () => {
      testFs._dirs.add(getGlobalContextDir());
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "global content",
      );
      testFs._files.set("/test-cwd/AGENTS.md", "local content");
      const result = getContextFilesStr(await getContextEntries());
      assert.equal(
        result,
        `# [lasso] AGENTS.md context files

## Path: /test-cwd/AGENTS.md

local content


## Path: /fake-home/.config/lasso/context/AGENTS.md

global content
`,
      );
    });
  });

  describe("getSkillsStr", () => {
    describe("lists and dedupes skills", () => {
      it("returns empty string when no skills are found", () => {
        const result = getSkillsStr([]);
        assert.equal(result, "");
      });

      it("lists skills found in skill directories", async () => {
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
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- my-skill: A test skill`,
        );
      });

      it("omits skills with model invocation disabled", async () => {
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/private/SKILL.md",
          "/fake-home/.config/lasso/skills/public/SKILL.md",
        ]);
        testFs._files.set(
          "/fake-home/.config/lasso/skills/private/SKILL.md",
          `---
name: private
description: A private skill
disable-model-invocation: true
---
# Private`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/public/SKILL.md",
          `---
name: public
description: A public skill\ndisable-model-invocation: false
---
# Public`,
        );

        const result = getSkillsStr(await getSkills());

        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- public: A public skill`,
        );
      });

      it("deduplicates by parsed name, keeping first occurrence", async () => {
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/local-skill/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/global-skill/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/local-skill/SKILL.md",
          `---
name: deploy
description: Local deploy
---
# Local`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/global-skill/SKILL.md",
          `---
name: deploy
description: Global deploy
---
# Global`,
        );
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- deploy: Local deploy`,
        );
      });

      it("does not return duplicate skills", async () => {
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/a/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/b/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/a/SKILL.md",
          `---
name: deploy
description: First
---
# A`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/b/SKILL.md",
          `---
name: deploy
description: Second
---
# B`,
        );
        const result = await getSkills();
        assert.equal(result.length, 1);
        assert.deepStrictEqual(result[0], {
          name: "deploy",
          description: "First",
          content: "# A",
          dir: "/test-cwd/.lasso/skills/a",
          source: "local",
        });
      });

      it("includes skills with different names", async () => {
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/a/SKILL.md",
          "/test-cwd/.lasso/skills/b/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/a/SKILL.md",
          `---
name: skill-a
description: First
---
`,
        );
        testFs._files.set(
          "/test-cwd/.lasso/skills/b/SKILL.md",
          `---
name: skill-b
description: Second
---
`,
        );
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- skill-a: First
- skill-b: Second`,
        );
      });
    });

    describe("skips invalid skills", () => {
      it("skips non-existent skill directories", async () => {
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
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- my-skill: A test skill`,
        );
      });

      it("skips malformed skill files", async () => {
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/bad/SKILL.md",
          "/fake-home/.config/lasso/skills/good/SKILL.md",
        ]);
        testFs._files.set(
          "/fake-home/.config/lasso/skills/bad/SKILL.md",
          "not front matter",
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/good/SKILL.md",
          `---
name: good
description: Valid
---
`,
        );
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- good: Valid`,
        );
      });

      it("skips entries where glob throws", async () => {
        mock.method(fsDeps, "glob", (pattern: string) => {
          if (pattern === "/test-cwd/.lasso/skills/**/SKILL.md")
            return Promise.reject(new Error("glob failed"));
          return testFs.glob(pattern);
        });
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/ok/SKILL.md",
        ]);
        testFs._files.set(
          "/fake-home/.config/lasso/skills/ok/SKILL.md",
          `---
name: ok
description: Works
---
`,
        );
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- ok: Works`,
        );
      });
    });

    describe("skill globs", () => {
      it("resolves a relative glob against the project directory", async () => {
        actions.config.setSkillGlobs({
          include: ["custom/skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/test-cwd/custom/skills/**/SKILL.md", [
          "/test-cwd/custom/skills/my-skill/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/custom/skills/my-skill/SKILL.md",
          `---
name: my-skill
description: From custom dir
---
`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "my-skill",
            description: "From custom dir",
            content: "",
            dir: "/test-cwd/custom/skills/my-skill",
            source: "glob",
          },
        ]);
      });

      it("loads a skill matched by an include glob", async () => {
        actions.config.setSkillGlobs({
          include: ["/custom/skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/custom/skills/**/SKILL.md", [
          "/custom/skills/custom-skill/SKILL.md",
        ]);
        testFs._files.set(
          "/custom/skills/custom-skill/SKILL.md",
          `---
name: custom-skill
description: From custom dir
---
`,
        );
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- custom-skill: From custom dir`,
        );
      });

      it("expands a leading tilde in an include glob", async () => {
        actions.config.setSkillGlobs({
          include: ["~/my-skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/fake-home/my-skills/**/SKILL.md", [
          "/fake-home/my-skills/tilde-skill/SKILL.md",
        ]);
        testFs._files.set(
          "/fake-home/my-skills/tilde-skill/SKILL.md",
          `---
name: tilde-skill
description: From home
---
`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "tilde-skill",
            description: "From home",
            dir: "/fake-home/my-skills/tilde-skill",
            source: "glob",
            content: "",
          },
        ]);
      });

      it("warns when an include glob matches no files", async () => {
        actions.config.setSkillGlobs({
          include: ["/nothing/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/nothing/**/SKILL.md", []);

        const result = await getSkills();

        assert.deepStrictEqual(result, []);
        assert.deepStrictEqual(getState().content.configWarningMessages, [
          "The skill glob `/nothing/**/SKILL.md` matched no files",
        ]);
      });

      it("records glob origin when a glob shadows local and global copies", async () => {
        actions.config.setSkillGlobs({
          include: ["/custom/skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/custom/skills/**/SKILL.md", [
          "/custom/skills/deploy/SKILL.md",
        ]);
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/deploy/SKILL.md",
        ]);
        testFs._files.set(
          "/custom/skills/deploy/SKILL.md",
          `---\nname: deploy\ndescription: Custom deploy\n---\n`,
        );
        testFs._files.set(
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
          `---\nname: deploy\ndescription: Local deploy\n---\n`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/deploy/SKILL.md",
          `---\nname: deploy\ndescription: Global deploy\n---\n`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "deploy",
            description: "Custom deploy",
            dir: "/custom/skills/deploy",
            content: "",
            source: "glob",
          },
        ]);
      });

      it("drops a skill matched by an exclude glob, including one from a built-in dir", async () => {
        actions.config.setSkillGlobs({
          include: [],
          exclude: ["**/.lasso/skills/skip/SKILL.md"],
        });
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

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "keep",
            description: "Kept",
            dir: "/test-cwd/.lasso/skills/keep",
            source: "local",
            content: "",
          },
        ]);
      });

      it("surfaces a global skill when its local copy is excluded", async () => {
        actions.config.setSkillGlobs({
          include: [],
          exclude: ["**/.lasso/skills/deploy/SKILL.md"],
        });
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/deploy/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
          `---
name: deploy
description: Local deploy
---
`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/deploy/SKILL.md",
          `---
name: deploy
description: Global deploy
---
`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "deploy",
            description: "Global deploy",
            dir: "/fake-home/.config/lasso/skills/deploy",
            source: "global",
            content: "",
          },
        ]);
      });

      it("drops a nested AGENTS.md matched by an exclude glob", async () => {
        actions.config.setSkillGlobs({
          include: [],
          exclude: ["**/src/AGENTS.md"],
        });
        testFs._gitLsFilesResults.set("**/AGENTS.md", [
          "/test-cwd/src/AGENTS.md",
          "/test-cwd/docs/AGENTS.md",
        ]);
        testFs._files.set("/test-cwd/src/AGENTS.md", "nested content");
        testFs._files.set("/test-cwd/docs/AGENTS.md", "docs content");

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "__lasso-context-for-/test-cwd/docs",
            description: "Context relevant for /test-cwd/docs",
            dir: "/test-cwd/docs",
            source: "agent-context",
            content: "docs content",
          },
        ]);
      });

      it("shadows a local skill with an include-matched one", async () => {
        actions.config.setSkillGlobs({
          include: ["/custom/skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/custom/skills/**/SKILL.md", [
          "/custom/skills/deploy/SKILL.md",
        ]);
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
        ]);
        testFs._files.set(
          "/custom/skills/deploy/SKILL.md",
          `---
name: deploy
description: Custom deploy
---
`,
        );
        testFs._files.set(
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
          `---
name: deploy
description: Local deploy
---
`,
        );
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- deploy: Custom deploy`,
        );
      });
    });

    it("records the origin of each discovered skill", async () => {
      actions.config.setSkillGlobs({
        include: ["/custom/**/SKILL.md"],
        exclude: [],
      });
      testFs._globResults.set("/custom/**/SKILL.md", [
        "/custom/deploy/SKILL.md",
      ]);
      testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
        "/test-cwd/.lasso/skills/local-skill/SKILL.md",
      ]);
      testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
        "/fake-home/.config/lasso/skills/global-skill/SKILL.md",
      ]);
      testFs._gitLsFilesResults.set("**/AGENTS.md", [
        "/test-cwd/src/AGENTS.md",
      ]);
      testFs._files.set(
        "/custom/deploy/SKILL.md",
        `---\nname: deploy\ndescription: Custom deploy\n---\n`,
      );
      testFs._files.set(
        "/test-cwd/.lasso/skills/local-skill/SKILL.md",
        `---\nname: local-skill\ndescription: Local skill\n---\n`,
      );
      testFs._files.set(
        "/fake-home/.config/lasso/skills/global-skill/SKILL.md",
        `---\nname: global-skill\ndescription: Global skill\n---\n`,
      );
      testFs._files.set("/test-cwd/src/AGENTS.md", "nested content");

      const result = await getSkills();

      assert.deepStrictEqual(result, [
        {
          name: "deploy",
          description: "Custom deploy",
          dir: "/custom/deploy",
          content: "",
          source: "glob",
        },
        {
          name: "local-skill",
          description: "Local skill",
          dir: "/test-cwd/.lasso/skills/local-skill",
          content: "",
          source: "local",
        },
        {
          name: "global-skill",
          description: "Global skill",
          dir: "/fake-home/.config/lasso/skills/global-skill",
          content: "",
          source: "global",
        },
        {
          name: "__lasso-context-for-/test-cwd/src",
          description: "Context relevant for /test-cwd/src",
          dir: "/test-cwd/src",
          content: "nested content",
          source: "agent-context",
        },
      ]);
    });

    it("drops a nested AGENTS.md matched by a context file exclude glob", async () => {
      actions.config.setContextFileGlobs({
        include: [],
        exclude: ["**/src/AGENTS.md"],
      });
      testFs._gitLsFilesResults.set("**/AGENTS.md", [
        "/test-cwd/src/AGENTS.md",
        "/test-cwd/docs/AGENTS.md",
      ]);
      testFs._files.set("/test-cwd/src/AGENTS.md", "nested content");
      testFs._files.set("/test-cwd/docs/AGENTS.md", "docs content");

      const result = await getSkills();

      assert.deepStrictEqual(result, [
        {
          name: "__lasso-context-for-/test-cwd/docs",
          description: "Context relevant for /test-cwd/docs",
          dir: "/test-cwd/docs",
          source: "agent-context",
          content: "docs content",
        },
      ]);
    });

    it("skips an AGENTS.md that arrived as a context entry", async () => {
      actions.config.setContextFileGlobs({
        include: ["docs/**/AGENTS.md"],
        exclude: [],
      });
      testFs._globResults.set("/test-cwd/docs/**/AGENTS.md", [
        "/test-cwd/docs/AGENTS.md",
      ]);
      testFs._files.set("/test-cwd/docs/AGENTS.md", "docs guidance");
      testFs._gitLsFilesResults.set("**/AGENTS.md", [
        "/test-cwd/docs/AGENTS.md",
      ]);
      actions.content.setContextEntries(await getContextEntries());

      const result = await getSkills();

      assert.deepStrictEqual(result, []);
    });

    describe("context skills", () => {
      it("includes nested AGENTS.md files as context skills", async () => {
        testFs._gitLsFilesResults.set("**/AGENTS.md", [
          "/test-cwd/src/AGENTS.md",
        ]);
        testFs._files.set("/test-cwd/src/AGENTS.md", "nested content");
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- __lasso-context-for-/test-cwd/src: Context relevant for /test-cwd/src`,
        );
      });

      it("excludes the root AGENTS.md from context skills", async () => {
        testFs._gitLsFilesResults.set("**/AGENTS.md", [
          "AGENTS.md",
          "/test-cwd/src/AGENTS.md",
        ]);
        testFs._files.set("/test-cwd/AGENTS.md", "root content");
        testFs._files.set("/test-cwd/src/AGENTS.md", "nested content");
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- __lasso-context-for-/test-cwd/src: Context relevant for /test-cwd/src`,
        );
      });

      it("nested AGENTS.md skills do not collide with regular skills", async () => {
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
        testFs._gitLsFilesResults.set("**/AGENTS.md", [
          "/test-cwd/src/AGENTS.md",
        ]);
        testFs._files.set("/test-cwd/src/AGENTS.md", "nested content");
        const result = getSkillsStr(await getSkills());
        assert.equal(
          result,
          `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

- my-skill: A test skill
- __lasso-context-for-/test-cwd/src: Context relevant for /test-cwd/src`,
        );
      });
    });
  });

  describe("getContextEntries", () => {
    it("warns when an agent file cannot be read", async () => {
      testFs._files.set("/test-cwd/AGENTS.md", "content");
      mock.method(fsDeps, "readFile", () =>
        Promise.reject(new Error("Permission denied")),
      );
      const getWrites = mockStdoutWrites();

      const result = await getContextEntries();

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to read the agent file at `/test-cwd/AGENTS.md`, ignoring. Error: Permission denied",
      ]);
    });

    it("does not warn when agent files are missing", async () => {
      const getWrites = mockStdoutWrites();

      const result = await getContextEntries();

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getWrites(), []);
    });

    it("returns the cwd agent file", async () => {
      testFs._files.set("/test-cwd/AGENTS.md", "# Project conventions");

      const result = await getContextEntries();

      assert.deepStrictEqual(result, [
        {
          filePath: "/test-cwd/AGENTS.md",
          source: "cwd",
          content: "# Project conventions",
        },
      ]);
    });

    it("returns the global agent file", async () => {
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "# Global conventions",
      );

      const result = await getContextEntries();

      assert.deepStrictEqual(result, [
        {
          filePath: "/fake-home/.config/lasso/context/AGENTS.md",
          source: "global",
          content: "# Global conventions",
        },
      ]);
    });

    it("combines cwd and global agent files in order", async () => {
      testFs._files.set("/test-cwd/AGENTS.md", "local content");
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "global content",
      );

      const result = await getContextEntries();

      assert.deepStrictEqual(result, [
        {
          filePath: "/test-cwd/AGENTS.md",
          content: "local content",
          source: "cwd",
        },
        {
          filePath: "/fake-home/.config/lasso/context/AGENTS.md",
          source: "global",
          content: "global content",
        },
      ]);
    });
    it("includes an AGENTS.md matched by an include glob", async () => {
      actions.config.setContextFileGlobs({
        include: ["docs/**/AGENTS.md"],
        exclude: [],
      });
      testFs._globResults.set("/test-cwd/docs/**/AGENTS.md", [
        "/test-cwd/docs/AGENTS.md",
      ]);
      testFs._files.set("/test-cwd/docs/AGENTS.md", "docs guidance");

      const result = await getContextEntries();

      assert.deepStrictEqual(result, [
        {
          filePath: "/test-cwd/docs/AGENTS.md",
          content: "docs guidance",
          source: "glob",
        },
      ]);
    });

    it("warns when a context file include glob matches no files", async () => {
      actions.config.setContextFileGlobs({
        include: ["/nothing/**/AGENTS.md"],
        exclude: [],
      });
      testFs._globResults.set("/nothing/**/AGENTS.md", []);

      const result = await getContextEntries();

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "The context file glob `/nothing/**/AGENTS.md` matched no files",
      ]);
    });

    it("records each context entry's origin, keeping glob matches first", async () => {
      actions.config.setContextFileGlobs({
        include: ["docs/**/AGENTS.md"],
        exclude: [],
      });
      testFs._globResults.set("/test-cwd/docs/**/AGENTS.md", [
        "/test-cwd/docs/AGENTS.md",
        "/test-cwd/AGENTS.md",
      ]);
      testFs._files.set("/test-cwd/docs/AGENTS.md", "docs content");
      testFs._files.set("/test-cwd/AGENTS.md", "local content");
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "global content",
      );

      const result = await getContextEntries();

      assert.deepStrictEqual(result, [
        {
          filePath: "/test-cwd/docs/AGENTS.md",
          content: "docs content",
          source: "glob",
        },
        {
          filePath: "/test-cwd/AGENTS.md",
          content: "local content",
          source: "glob",
        },
        {
          filePath: "/fake-home/.config/lasso/context/AGENTS.md",
          content: "global content",
          source: "global",
        },
      ]);
    });

    it("drops the cwd agent file matched by an exclude glob", async () => {
      actions.config.setContextFileGlobs({
        include: [],
        exclude: ["/test-cwd/AGENTS.md"],
      });
      testFs._files.set("/test-cwd/AGENTS.md", "local content");
      testFs._files.set(
        "/fake-home/.config/lasso/context/AGENTS.md",
        "global content",
      );

      const result = await getContextEntries();

      assert.deepStrictEqual(result, [
        {
          filePath: "/fake-home/.config/lasso/context/AGENTS.md",
          source: "global",
          content: "global content",
        },
      ]);
    });
  });

  describe("getSkills", () => {
    describe("loads and filters skills", () => {
      it("warns when a skill agent file cannot be read", async () => {
        testFs._gitLsFilesResults.set("**/AGENTS.md", ["/repo/src/AGENTS.md"]);
        const getWrites = mockStdoutWrites();

        const result = await getSkills();

        assert.deepStrictEqual(result, []);
        assert.deepStrictEqual(getWrites(), []);
        assert.deepStrictEqual(getState().content.configWarningMessages, [
          "Failed to read the agent file at `/repo/src/AGENTS.md`, ignoring. Error: ENOENT: /repo/src/AGENTS.md",
        ]);
      });

      it("warns when listing the agent files with git fails", async () => {
        mockGitLsFilesRejection();
        const writes = mockStdoutWrites();

        const result = await getSkills();

        assert.deepStrictEqual(result, []);
        assert.deepStrictEqual(writes(), []);
        assert.deepStrictEqual(getState().content.configWarningMessages, [
          "Failed to list the agent files, ignoring. Error: git failed",
        ]);
      });

      it("warns when listing the skill files in a dir fails", async () => {
        mock.method(fsDeps, "glob", () =>
          Promise.reject(new Error("glob failed")),
        );
        const writes = mockStdoutWrites();

        const result = await getSkills();

        assert.deepStrictEqual(result, []);
        assert.deepStrictEqual(writes(), []);
        assert.deepStrictEqual(getState().content.configWarningMessages, [
          "Failed to list the skill files in `/test-cwd/.lasso/skills`, ignoring. Error: glob failed",
          "Failed to list the skill files in `/test-cwd/.agents/skills`, ignoring. Error: glob failed",
          "Failed to list the skill files in `/fake-home/.config/lasso/skills`, ignoring. Error: glob failed",
          "Failed to list the skill files in `/fake-home/.agents/skills`, ignoring. Error: glob failed",
        ]);
      });

      it("returns skills from skill directories with front matter stripped", async () => {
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

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "my-skill",
            description: "A test skill",
            dir: "/fake-home/.config/lasso/skills/my-skill",
            source: "global",
            content: "# Body",
          },
        ]);
      });

      it("returns skills from include globs, then local and global dirs in order", async () => {
        actions.config.setSkillGlobs({
          include: ["/custom/skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/custom/skills/**/SKILL.md", [
          "/custom/skills/custom-skill/SKILL.md",
        ]);
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/local-skill/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/global-skill/SKILL.md",
        ]);
        testFs._files.set(
          "/custom/skills/custom-skill/SKILL.md",
          `---
name: custom-skill
description: From custom dir
---
`,
        );
        testFs._files.set(
          "/test-cwd/.lasso/skills/local-skill/SKILL.md",
          `---
name: local-skill
description: From local dir
---
`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/global-skill/SKILL.md",
          `---
name: global-skill
description: From global dir
---
`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "custom-skill",
            description: "From custom dir",
            dir: "/custom/skills/custom-skill",
            source: "glob",
            content: "",
          },
          {
            name: "local-skill",
            description: "From local dir",
            dir: "/test-cwd/.lasso/skills/local-skill",
            source: "local",
            content: "",
          },
          {
            name: "global-skill",
            description: "From global dir",
            dir: "/fake-home/.config/lasso/skills/global-skill",
            source: "global",
            content: "",
          },
        ]);
      });

      it("prefers include globs over every built-in skill directory", async () => {
        actions.config.setSkillGlobs({
          include: ["/custom/skills/**/SKILL.md"],
          exclude: [],
        });
        testFs._globResults.set("/custom/skills/**/SKILL.md", [
          "/custom/skills/all/SKILL.md",
        ]);
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/all/SKILL.md",
          "/test-cwd/.lasso/skills/project-lasso/SKILL.md",
        ]);
        testFs._globResults.set("/test-cwd/.agents/skills/**/SKILL.md", [
          "/test-cwd/.agents/skills/all/SKILL.md",
          "/test-cwd/.agents/skills/project-lasso/SKILL.md",
          "/test-cwd/.agents/skills/project-agent/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/all/SKILL.md",
          "/fake-home/.config/lasso/skills/project-lasso/SKILL.md",
          "/fake-home/.config/lasso/skills/project-agent/SKILL.md",
          "/fake-home/.config/lasso/skills/global-lasso/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.agents/skills/**/SKILL.md", [
          "/fake-home/.agents/skills/all/SKILL.md",
          "/fake-home/.agents/skills/project-lasso/SKILL.md",
          "/fake-home/.agents/skills/project-agent/SKILL.md",
          "/fake-home/.agents/skills/global-lasso/SKILL.md",
          "/fake-home/.agents/skills/global-agent/SKILL.md",
        ]);

        for (const [path, content] of [
          [
            "/custom/skills/all/SKILL.md",
            `---
name: all
description: Custom
---
`,
          ],
          [
            "/test-cwd/.lasso/skills/all/SKILL.md",
            `---
name: all
description: Project lasso
---
`,
          ],
          [
            "/test-cwd/.lasso/skills/project-lasso/SKILL.md",
            `---
name: project-lasso
description: Project lasso
---
`,
          ],
          [
            "/test-cwd/.agents/skills/all/SKILL.md",
            `---
name: all
description: Project agent
---
`,
          ],
          [
            "/test-cwd/.agents/skills/project-lasso/SKILL.md",
            `---
name: project-lasso
description: Project agent
---
`,
          ],
          [
            "/test-cwd/.agents/skills/project-agent/SKILL.md",
            `---
name: project-agent
description: Project agent
---
`,
          ],
          [
            "/fake-home/.config/lasso/skills/all/SKILL.md",
            `---
name: all
description: Global lasso
---
`,
          ],
          [
            "/fake-home/.config/lasso/skills/project-lasso/SKILL.md",
            `---
name: project-lasso
description: Global lasso
---
`,
          ],
          [
            "/fake-home/.config/lasso/skills/project-agent/SKILL.md",
            `---
name: project-agent
description: Global lasso
---
`,
          ],
          [
            "/fake-home/.config/lasso/skills/global-lasso/SKILL.md",
            `---
name: global-lasso
description: Global lasso
---
`,
          ],
          [
            "/fake-home/.agents/skills/all/SKILL.md",
            `---
name: all
description: Global agent
---
`,
          ],
          [
            "/fake-home/.agents/skills/project-lasso/SKILL.md",
            `---
name: project-lasso
description: Global agent
---
`,
          ],
          [
            "/fake-home/.agents/skills/project-agent/SKILL.md",
            `---
name: project-agent
description: Global agent
---
`,
          ],
          [
            "/fake-home/.agents/skills/global-lasso/SKILL.md",
            `---
name: global-lasso
description: Global agent
---
`,
          ],
          [
            "/fake-home/.agents/skills/global-agent/SKILL.md",
            `---
name: global-agent
description: Global agent
---
`,
          ],
        ] as const) {
          testFs._files.set(path, content);
        }

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "all",
            description: "Custom",
            dir: "/custom/skills/all",
            source: "glob",
            content: "",
          },
          {
            name: "project-lasso",
            description: "Project lasso",
            dir: "/test-cwd/.lasso/skills/project-lasso",
            source: "local",
            content: "",
          },
          {
            name: "project-agent",
            description: "Project agent",
            dir: "/test-cwd/.agents/skills/project-agent",
            source: "local",
            content: "",
          },
          {
            name: "global-lasso",
            description: "Global lasso",
            dir: "/fake-home/.config/lasso/skills/global-lasso",
            source: "global",
            content: "",
          },
          {
            name: "global-agent",
            description: "Global agent",
            dir: "/fake-home/.agents/skills/global-agent",
            source: "global",
            content: "",
          },
        ]);
      });

      it("deduplicates skills by name keeping the first occurrence", async () => {
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
        ]);
        testFs._globResults.set("/fake-home/.config/lasso/skills/**/SKILL.md", [
          "/fake-home/.config/lasso/skills/deploy/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/deploy/SKILL.md",
          `---
name: deploy
description: Local deploy
---
`,
        );
        testFs._files.set(
          "/fake-home/.config/lasso/skills/deploy/SKILL.md",
          `---
name: deploy
description: Global deploy
---
`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "deploy",
            description: "Local deploy",
            dir: "/test-cwd/.lasso/skills/deploy",
            source: "local",
            content: "",
          },
        ]);
      });

      it("skips malformed skill files", async () => {
        testFs._globResults.set("/test-cwd/.lasso/skills/**/SKILL.md", [
          "/test-cwd/.lasso/skills/broken/SKILL.md",
          "/test-cwd/.lasso/skills/valid/SKILL.md",
        ]);
        testFs._files.set(
          "/test-cwd/.lasso/skills/broken/SKILL.md",
          "no front matter",
        );
        testFs._files.set(
          "/test-cwd/.lasso/skills/valid/SKILL.md",
          `---
name: valid-skill
description: A valid skill
---
`,
        );

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "valid-skill",
            description: "A valid skill",
            dir: "/test-cwd/.lasso/skills/valid",
            source: "local",
            content: "",
          },
        ]);
      });
    });

    describe("context skills", () => {
      it("converts nested git-tracked agent files into context skills", async () => {
        testFs._gitLsFilesResults.set("**/AGENTS.md", ["/repo/src/AGENTS.md"]);
        testFs._files.set("/repo/src/AGENTS.md", "# Team conventions");

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "__lasso-context-for-/repo/src",
            description: "Context relevant for /repo/src",
            dir: "/repo/src",
            source: "agent-context",
            content: "# Team conventions",
          },
        ]);
      });

      it("excludes the root agent file from context skills", async () => {
        testFs._gitLsFilesResults.set("**/AGENTS.md", [
          "AGENTS.md",
          "/repo/AGENTS.md",
        ]);
        testFs._files.set("/repo/AGENTS.md", "# Repo conventions");

        const result = await getSkills();

        assert.deepStrictEqual(result, [
          {
            name: "__lasso-context-for-/repo",
            description: "Context relevant for /repo",
            dir: "/repo",
            source: "agent-context",
            content: "# Repo conventions",
          },
        ]);
      });
    });
  });

  describe("getSkillJSON", () => {
    it("warns and returns null when the file does not exist", async () => {
      const writes = mockStdoutWrites();

      const result = await getSkillJSON("/some/dir/SKILL.md", "local");

      assert.equal(result, null);
      assert.deepStrictEqual(writes(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to read the skill at /some/dir/SKILL.md, ignoring. Error: ENOENT: /some/dir/SKILL.md",
      ]);
    });

    it("warns and returns null when the front matter is not valid YAML", async () => {
      testFs._files.set(
        "/skill-dir/SKILL.md",
        `---
name: [
---
# Deploy`,
      );
      const writes = mockStdoutWrites();

      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");

      assert.equal(result, null);
      assert.deepStrictEqual(writes(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Malformed skill at /skill-dir/SKILL.md! A skill's front matter must contain valid YAML between `---` and `---`.",
      ]);
    });

    it("warns and returns null when the front matter lacks a description", async () => {
      testFs._files.set(
        "/skill-dir/SKILL.md",
        `---
name: deploy
---
# Deploy`,
      );
      const writes = mockStdoutWrites();

      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");

      assert.equal(result, null);
      assert.deepStrictEqual(writes(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Malformed skill at /skill-dir/SKILL.md! A skill's front matter must contain a `name`, a `description`, and an optional boolean `disable-model-invocation` field.",
      ]);
    });

    it("warns and returns null when disable-model-invocation is not a boolean", async () => {
      testFs._files.set(
        "/skill-dir/SKILL.md",
        `---
name: deploy
description: Deploy the app
disable-model-invocation: "true"
---
# Deploy`,
      );

      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");

      assert.strictEqual(result, null);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Malformed skill at /skill-dir/SKILL.md! A skill's front matter must contain a `name`, a `description`, and an optional boolean `disable-model-invocation` field.",
      ]);
    });

    it("parses valid SKILL.md front matter", async () => {
      testFs._files.set(
        "/skill-dir/SKILL.md",
        `---
name: deploy
description: Deploy the app
---
# Deploy`,
      );
      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");
      assert.deepStrictEqual(result, {
        name: "deploy",
        description: "Deploy the app",
        content: "# Deploy",
        dir: "/skill-dir",
        source: "local",
      });
    });

    it("returns null when front matter is missing name", async () => {
      testFs._files.set(
        "/skill-dir/SKILL.md",
        `---
description: No name here
---
`,
      );
      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");
      assert.equal(result, null);
    });

    it("returns null when front matter is missing description", async () => {
      testFs._files.set(
        "/skill-dir/SKILL.md",
        `---
name: deploy
---
`,
      );
      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");
      assert.equal(result, null);
    });

    it("returns null when path is a directory", async () => {
      testFs._dirs.add("/skill-dir");
      const result = await getSkillJSON("/skill-dir", "local");
      assert.equal(result, null);
    });

    it("returns null when readFile fails", async () => {
      const result = await getSkillJSON("/skill-dir/SKILL.md", "local");
      assert.equal(result, null);
    });
  });

  describe("parseFrontMatter", () => {
    describe("returns null for malformed content", () => {
      it("returns null when content does not start with ---\\n", () => {
        const result = parseFrontMatter("no front matter here");
        assert.equal(result, null);
      });

      it("returns null when content starts with --- but no newline", () => {
        const result = parseFrontMatter("---foo");
        assert.equal(result, null);
      });

      it("returns null when no closing delimiter", () => {
        const result = parseFrontMatter(`---
name: test
`);
        assert.equal(result, null);
      });

      it("returns null when yaml string is empty", () => {
        const result = parseFrontMatter(`---
---
body`);
        assert.equal(result, null);
      });
    });

    describe("parses valid front matter", () => {
      it("parses valid front matter with attributes and body", () => {
        const result = parseFrontMatter(
          `---
name: my-skill
description: A skill
---
# Body content`,
        );
        assert.deepStrictEqual(result, {
          data: { name: "my-skill", description: "A skill" },
          body: "# Body content",
        });
      });

      it("parses front matter with no body", () => {
        const result = parseFrontMatter(`---
name: test
---
`);
        assert.deepStrictEqual(result, {
          data: { name: "test" },
          body: "",
        });
      });

      it("preserves body containing dashes", () => {
        const result = parseFrontMatter(
          `---
key: val
---
Body with --- inside
and more text`,
        );
        assert.deepStrictEqual(result, {
          data: { key: "val" },
          body: `Body with --- inside
and more text`,
        });
      });

      it("parses front matter when closing delimiter lacks trailing newline", () => {
        const result = parseFrontMatter(`---
key: val
---`);
        assert.deepStrictEqual(result, {
          data: { key: "val" },
          body: "",
        });
      });
    });

    describe("returns null for invalid yaml", () => {
      it("returns null on invalid yaml", () => {
        const result = parseFrontMatter(`---
* invalid
* ---
*  body`);
        assert.equal(result, null);
      });

      it("returns null on unclosed flow sequence in yaml", () => {
        const result = parseFrontMatter(`---
key: [unclosed
---
body`);
        assert.equal(result, null);
      });
    });
  });
});

describe("fence", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("getPrettyApiDuration", () => {
    beforeEach(() => {
      actions.resetState();
    });

    describe("milliseconds", () => {
      it("formats sub-second duration as milliseconds", () => {
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_500_000_000));
        actions.usage.setApiEndTime();

        const result = getPrettyApiDuration();
        assert.strictEqual(result, "500ms");
      });

      it("includes microseconds when requested", () => {
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_234_567_890));
        actions.usage.setApiEndTime();

        const result = getPrettyApiDuration({ includeMicroseconds: true });
        assert.strictEqual(result, "234.567ms");
      });

      it("truncates nanoseconds", () => {
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_123_456));
        actions.usage.setApiEndTime();

        const result = getPrettyApiDuration({ includeMicroseconds: true });
        assert.strictEqual(result, "0.123ms");
      });
    });

    describe("seconds and minutes", () => {
      it("formats seconds and milliseconds", () => {
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(6_500_000_000));
        actions.usage.setApiEndTime();

        const result = getPrettyApiDuration();
        assert.strictEqual(result, "5s 500ms");
      });

      it("formats minutes, zero seconds, and milliseconds", () => {
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(121_500_000_000));
        actions.usage.setApiEndTime();

        const result = getPrettyApiDuration();
        assert.strictEqual(result, "2m 0s 500ms");
      });

      it("formats minutes, seconds, and milliseconds", () => {
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(126_500_000_000));
        actions.usage.setApiEndTime();

        const result = getPrettyApiDuration();
        assert.strictEqual(result, "2m 5s 500ms");
      });
    });

    it("clamps negative durations from clock skew to zero", () => {
      mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
      actions.usage.setApiStartTime();
      mock.method(process.hrtime, "bigint", () => BigInt(500_000_000));
      actions.usage.setApiEndTime();

      const result = getPrettyApiDuration();
      assert.strictEqual(result, "0ms");
    });
  });
});

describe("config", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("initStateRepeatable", () => {
    it("splits the editor pane before the editor-ready callback runs", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, editorPaneHeight: 10 }),
      );
      setInsideTmux();
      const calls = mockTmuxCalls([{ stdout: "%4\n" }, {}]);
      let editorPaneId: string | null = null;

      await initState({
        argv: [],
        onEditorReady: () => {
          editorPaneId = getState().terminal.editorPaneId;
        },
      });

      assert.deepStrictEqual(
        { calls, editorPaneId },
        {
          calls: [
            [
              "split-window",
              "-v",
              "-l",
              "10",
              "-d",
              "-P",
              "-F",
              "#{pane_id}",
              "-t",
              "%3",
              "trap '' INT QUIT; exec tail -f /dev/null",
            ],
            ["select-pane", "-T", "editor", "-t", "%4"],
          ],
          editorPaneId: "%4",
        },
      );
    });

    it("calls the editor-ready callback after preparing the editor path", async () => {
      let editorPath = "";

      await initState({
        argv: [],
        onEditorReady: () => {
          editorPath = getState().terminal.tempFilePaths.editor;
        },
      });

      assert.strictEqual(editorPath, "/tmp/lasso-editor-test-uuid.txt");
    });

    it("initializes distinct temp file paths", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });

      assert.deepStrictEqual(getState().terminal.tempFilePaths, {
        editor: "/tmp/lasso-editor-test-uuid.txt",
        recorder: "/tmp/lasso-recorder-test-uuid.wav",
        pager: "/tmp/lasso-pager-test-uuid.txt",
      });
      assert.deepStrictEqual(
        [
          testFs._files.has("/tmp/lasso-editor-test-uuid.txt"),
          testFs._files.has("/tmp/lasso-recorder-test-uuid.wav"),
          testFs._files.has("/tmp/lasso-pager-test-uuid.txt"),
        ],
        [false, false, false],
      );
    });

    it("updates config and context without resetting the session start", async () => {
      const startedAt = getState().session.startedAt;
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.strictEqual(getState().session.startedAt, startedAt);
      const tempFilePaths = getState().terminal.tempFilePaths;

      const globalConfigStr = JSON.stringify({
        ...testConfig,
        model: "claude-haiku-4-5",
      });
      testFs._files.set(getGlobalConfigPath(), globalConfigStr);

      await initStateRepeatable({ argv: [] });

      assert.strictEqual(getState().session.startedAt, startedAt);
      assert.strictEqual(getState().content.globalConfigStr, globalConfigStr);
      assert.strictEqual(getState().config.model, "claude-haiku-4-5");
      assert.deepStrictEqual(getState().terminal.tempFilePaths, tempFilePaths);
    });

    it("lists the saved sessions, pruning the expired history", async () => {
      setupTestContext({ now: 1_000_000_000_000 });
      addSavedSessionRows("expired", 999_000_000_000);
      addSavedSessionRows("session one", 1_000_000_000_000);
      addSavedSessionRows("session two", 999_999_000_000);
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });

      assert.deepStrictEqual(getState().session.savedSessions, [
        { sessionId: "session one", startedAt: 1_000_000_000_000 },
        { sessionId: "session two", startedAt: 999_999_000_000 },
      ]);
      assert.strictEqual(loadSessionHistory("expired"), null);

      addSavedSessionRows("session three", 1_000_000_500_000);

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(getState().session.savedSessions, [
        { sessionId: "session three", startedAt: 1_000_000_500_000 },
        { sessionId: "session one", startedAt: 1_000_000_000_000 },
        { sessionId: "session two", startedAt: 999_999_000_000 },
      ]);
    });

    it("does not reset the session start or the debug log path", async () => {
      const startedAt = getState().session.startedAt;
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initStateRepeatable({ argv: [] });

      assert.strictEqual(getState().session.startedAt, startedAt);
      assert.strictEqual(getState().debug.debugLogPath, "");
    });

    it("wires the tools content string for token counting", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initStateRepeatable({ argv: [] });

      assert.strictEqual(getToolsContentStr(), stringifyTools());
    });

    it("re-probes bat on reload, turning availability off and warning when bat disappears", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          model: "gpt-4",
          baseURL: "https://api.example.com",
          contextWindowPerModel: { "gpt-4": 100_000 },
        }),
      );
      mockExecaCalls([
        { stdout: "bat 0.24.0\n" },
        { error: new Error("bat: command not found") },
      ]);

      await initState({ argv: [] });
      assert.strictEqual(getState().content.batAvailable, true);

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(getBatState(), {
        batAvailable: false,
        configWarningMessages: [
          "`bat` is not available; consider installing it to properly render markdown responses",
        ],
      });
    });

    it("splits the editor pane on reload when the height is switched on", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));
      setInsideTmux();

      await initState({ argv: [] });
      const calls = mockTmuxCalls([{ stdout: "%4\n" }, {}]);
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, editorPaneHeight: 10 }),
      );

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(
        { calls, editorPaneId: getState().terminal.editorPaneId },
        {
          calls: [
            [
              "split-window",
              "-v",
              "-l",
              "10",
              "-d",
              "-P",
              "-F",
              "#{pane_id}",
              "-t",
              "%3",
              "trap '' INT QUIT; exec tail -f /dev/null",
            ],
            ["select-pane", "-T", "editor", "-t", "%4"],
          ],
          editorPaneId: "%4",
        },
      );
    });

    it("resizes a held editor pane to the reloaded height", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });
      actions.terminal.setEditorPaneId("%4");
      const calls = mockTmuxCalls([{}]);
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, editorPaneHeight: 20 }),
      );

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(
        { calls, editorPaneId: getState().terminal.editorPaneId },
        {
          calls: [["resize-pane", "-t", "%4", "-y", "20"]],
          editorPaneId: "%4",
        },
      );
    });

    it("closes the editor pane on reload when the height is switched off", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });
      actions.terminal.setEditorPaneId("%4");
      const calls = mockTmuxCalls([{}]);
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, suppressStartupDurations: true }),
      );

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(
        { calls, editorPaneId: getState().terminal.editorPaneId },
        { calls: [["kill-pane", "-t", "%4"]], editorPaneId: null },
      );
    });

    it("opens the editor full-screen after a reload closed the pane", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });
      actions.terminal.setEditorPaneId("%4");
      mockTmuxCalls([{}]);
      const { spawned } = mockEditorSpawn();
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, suppressStartupDurations: true }),
      );

      await initStateRepeatable({ argv: [] });
      actions.terminal.setRl(makeFakeRl({ line: "" }));
      await spawnAndReadEditorContent();

      assert.deepStrictEqual(spawned, ["vi '/tmp/lasso-editor-test-uuid.txt'"]);
    });

    it("warns once on reload when the height is on but lasso is not inside tmux", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });
      const getWrites = mockStdoutWrites();
      const calls = mockTmuxCalls([]);
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          editorPaneHeight: 10,
          suppressStartupDurations: true,
        }),
      );

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(
        {
          calls,
          writes: getWrites(),
          editorPaneId: getState().terminal.editorPaneId,
        },
        {
          calls: [],
          writes: [
            `${YELLOW}▲ The editor pane is off because lasso is not running inside tmux${RESET}\n`,
          ],
          editorPaneId: null,
        },
      );
    });

    it("runs no tmux command and prints nothing on a reload with the pane off", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });
      const getWrites = mockStdoutWrites();
      const calls = mockTmuxCalls([]);
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, suppressStartupDurations: true }),
      );

      await initStateRepeatable({ argv: [] });

      assert.deepStrictEqual(
        { calls, writes: getWrites() },
        { calls: [], writes: [] },
      );
    });

    it("probes bat once at startup", async () => {
      testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));
      const commands: string[] = [];
      mockExecaCalls([{ stdout: "bat 0.24.0\n" }], commands);

      await initState({ argv: [] });

      assert.deepStrictEqual(
        commands.filter((command) => command === "bat --version"),
        ["bat --version"],
      );
    });

    describe("startup loading state", () => {
      it("shows one loading line and one total duration", async () => {
        testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));
        actions.terminal.setIsInitializing(true);
        const hrtimeValues = [BigInt(1_000_000_000)];
        mock.method(
          process.hrtime,
          "bigint",
          () => hrtimeValues.shift() ?? BigInt(1_234_567_890),
        );
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

        await initState({ argv: [] });

        assert.deepStrictEqual(getWrites(), [
          "\r| Initializing… (type to queue a message)",
          "\r                                         \r",
          `${GREEN}Initialized in 234.567ms${RESET}\n`,
        ]);
      });

      it("prints the duration around a reload too, without the initializing hint", async () => {
        testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));
        actions.terminal.setIsInitializing(true);
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

        await initState({ argv: [] });
        actions.terminal.setIsInitializing(false);
        await initStateRepeatable({ argv: [] });

        assert.deepStrictEqual(getWrites(), [
          "\r| Initializing… (type to queue a message)",
          "\r                                         \r",
          `${GREEN}Initialized in 0.0ms${RESET}\n`,
          "\r|",
          "\r \r",
          `${GREEN}Initialized in 0.0ms${RESET}\n`,
        ]);
      });

      it("prints no duration when suppressStartupDurations is set", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({ ...testConfig, suppressStartupDurations: true }),
        );
        actions.terminal.setIsInitializing(true);
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

        await initState({ argv: [] });

        assert.deepStrictEqual(getWrites(), [
          "\r| Initializing… (type to queue a message)",
          "\r                                         \r",
        ]);
      });

      it("prints nothing during a headless initialization", async () => {
        testFs._files.set(getGlobalConfigPath(), JSON.stringify(testConfig));
        actions.terminal.setIsHeadless(true);
        const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

        await initState({ argv: [] });

        assert.deepStrictEqual(getWrites(), []);
      });
    });
  });

  describe("initBatAvailable", () => {
    it("sets bat as available and warns about nothing when the probe resolves", async () => {
      const commands: string[] = [];
      mockExecaCalls([{ stdout: "bat 0.24.0\n" }], commands);

      await initBatAvailable();

      assert.deepStrictEqual(getState().content.batAvailable, true);
      assert.deepStrictEqual(getState().content.configWarningMessages, []);
      assert.deepStrictEqual(commands, ["bat --version"]);
    });

    it("unsets bat and warns when the probe rejects", async () => {
      mockExecaCalls([{ error: new Error("bat: command not found") }]);

      await initBatAvailable();

      assert.deepStrictEqual(getState().content.batAvailable, false);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "`bat` is not available; consider installing it to properly render markdown responses",
      ]);
    });
  });
});

function sendTestMail() {
  sendMail({
    senderSessionId: "other-session",
    recipients: ["test-uuid"],
    body: "first",
  });
}

describe("input", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  let getWrites: () => string[];

  beforeEach(() => {
    setupTestContext();
    testProcessEnv._set("SHELL", "/bin/zsh");
    getWrites = mockStdoutWrites();
  });

  describe("createReadline", () => {
    it("redraws without a prompt of its own", () => {
      createReadline(new PassThrough());

      mutedStdout.emit("resize");

      assert.strictEqual(
        getWrites().map(String).join(""),
        "\x1b[1G\x1b[0J \x1b[1G",
      );
    });
  });

  describe("initStdout", () => {
    it("emits a muted resize and resizes the held editor pane on a terminal resize", async () => {
      setHeldEditorPane(20, "%4");
      const calls = mockTmuxCalls([{ stdout: "40\n" }, {}]);
      const { emitResize } = mockStdoutOn();
      let mutedResizeCount = 0;
      mutedStdout.once("resize", () => {
        mutedResizeCount++;
      });

      initStdout();
      emitResize();
      await flushPromises();

      assert.deepStrictEqual(
        { calls, mutedResizeCount },
        {
          calls: [
            ["display-message", "-p", "-t", "%4", "#{window_height}"],
            ["resize-pane", "-t", "%4", "-y", "20"],
          ],
          mutedResizeCount: 1,
        },
      );
    });

    it("registers no resize listener when stdout is not a tty", () => {
      mock.method(processDeps.stdout, "isTTY", () => false);
      const { onEvents } = mockStdoutOn();

      initStdout();

      assert.deepStrictEqual(onEvents, []);
    });
  });

  describe("createGatedStdinInput", () => {
    it("discards keys typed while a handoff closes the gate", async () => {
      const source = new PassThrough();
      const rl = makeGatedTerminalRl(source);
      let answer = "";
      const questionPromise = rl.question("prompt: ").then((value) => {
        answer = value;
        return value;
      });

      await handOffTerminal(async () => {
        source.write("abc\r");
        await flushPromises();
      }, "close");
      await flushPromises();

      assert.strictEqual(rl.line, "");
      assert.strictEqual(answer, "");

      source.write("yes\r");
      await questionPromise;

      assert.strictEqual(answer, "yes");
      rl.close();
    });

    it("forwards keys typed while the gate is open", async () => {
      const source = new PassThrough();
      const rl = makeGatedTerminalRl(source);

      source.write("hello");
      await flushPromises();

      assert.strictEqual(rl.line, "hello");
      rl.close();
    });
  });

  describe("executeUserInput", () => {
    it("spawns the command asynchronously and clears its abort controller after exit", async () => {
      const { spawned, spawnArgs, spawnOptions, settle } = mockUserInputSpawn({
        autoExit: false,
      });
      const execution = executeUserInput("! echo hello");
      const controller = getState().abortControllers.executeUserInput;
      assert(controller !== null);
      assert.strictEqual(getState().terminal.isExecutingUserInput, true);

      assert.deepStrictEqual(spawned, ["/bin/zsh"]);
      assert.deepStrictEqual(spawnArgs, [["-i", "+m", "-c", " echo hello"]]);
      assert.deepStrictEqual(spawnOptions, [
        {
          stdio: "inherit",
          cancelSignal: controller.signal,
          reject: false,
        },
      ]);
      settle({ failed: false });
      await execution;

      assert.strictEqual(getState().abortControllers.executeUserInput, null);
      assert.strictEqual(getState().terminal.isExecutingUserInput, false);
    });

    it("cancels the pending ding when the shell command runs", async () => {
      const { settle } = mockUserInputSpawn({ autoExit: false });
      actions.config.setDingOnIdle(true);
      const timeouts = mockSetTimeout();
      armDing();

      const execution = executeUserInput("! echo hello");
      await fireTimeout(timeouts[0]);
      settle({ failed: false });
      await execution;

      assert.strictEqual(timeouts[0]?.isCleared, true);
    });

    it("closes the stdin gate while the shell runs and opens it afterward", async () => {
      const { settle } = mockUserInputSpawn({ autoExit: false });

      const execution = executeUserInput("! echo hello");
      assert.strictEqual(isStdinGated(), true);

      settle({ failed: false });
      await execution;
      assert.strictEqual(isStdinGated(), true);

      await flushPromises();

      assert.strictEqual(isStdinGated(), false);
    });

    it("pauses stdin while the shell runs and resumes it afterward", async () => {
      const calls = mockStdinPauseResume();
      const { settle } = mockUserInputSpawn({ autoExit: false });

      const execution = executeUserInput("! echo hello");
      assert.deepStrictEqual(calls, ["pause"]);

      settle({ failed: false });
      await execution;

      assert.deepStrictEqual(calls, ["pause", "resume"]);
    });

    it("resumes stdin when the command fails to spawn", async () => {
      const calls = mockStdinPauseResume();
      mockUserInputSpawn({ spawnError: new Error("spawn failed") });
      mockStdoutWrites();

      await executeUserInput("! echo hello");
      await flushPromises();

      assert.deepStrictEqual(calls, ["pause", "resume"]);
      assert.strictEqual(isStdinGated(), false);
    });

    it("falls back to /bin/sh when SHELL is unset", async () => {
      testProcessEnv._clear();
      const { spawned, spawnArgs } = mockUserInputSpawn();

      await executeUserInput("! echo hello");

      assert.deepStrictEqual(spawned, ["/bin/sh"]);
      assert.deepStrictEqual(spawnArgs, [["-i", "-c", " echo hello"]]);
    });

    it("prints an error when the command fails to spawn", async () => {
      const { spawned, spawnArgs } = mockUserInputSpawn({
        spawnError: new Error("spawn failed"),
      });
      const getWrites = mockStdoutWrites();

      await executeUserInput("! echo hello");

      assert.deepStrictEqual(spawned, ["/bin/zsh"]);
      assert.deepStrictEqual(spawnArgs, [["-i", "+m", "-c", " echo hello"]]);
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}${BOLD}$${BOLD_RESET}${RESET}${GREY}  echo hello${RESET}\n`,
        `${RED}‼ Error while executing the user input. Error: spawn failed${RESET}\n`,
      ]);
      assert.strictEqual(getState().abortControllers.executeUserInput, null);
      assert.strictEqual(getState().terminal.isExecutingUserInput, false);
    });

    it("aborts the running command on SIGINT", async () => {
      let sigint: (() => void) | undefined;
      const rl = makeFakeRl({
        on: (_event: string, listener: () => void) => {
          sigint = listener;
        },
      });
      const { spawnArgs, spawnOptions, settle } = mockUserInputSpawn({
        autoExit: false,
      });
      const execution = executeUserInput("! sleep 10");
      const controller = getState().abortControllers.executeUserInput;
      assert(controller !== null);
      initSigInt(rl);
      assert(sigint !== undefined);
      sigint();

      assert.strictEqual(controller.signal.aborted, true);
      assert.deepStrictEqual(spawnArgs, [["-i", "+m", "-c", " sleep 10"]]);
      assert.deepStrictEqual(spawnOptions, [
        {
          stdio: "inherit",
          cancelSignal: controller.signal,
          reject: false,
        },
      ]);
      settle(
        fakeExecaError({ message: "Command was killed", isCanceled: true }),
      );
      await execution;
      await flushPromises();

      assert.strictEqual(getState().abortControllers.executeUserInput, null);
      assert.strictEqual(getState().terminal.isExecutingUserInput, false);
      assert.strictEqual(isStdinGated(), false);
    });
  });

  describe("resolveNextInput", () => {
    beforeEach(() => {
      actions.terminal.resetStdout();
      actions.terminal.setRl(makeFakeRl());
    });

    it("marks the message prompt pending while its question runs", async () => {
      let awaitingDuringQuestion: boolean | undefined;
      actions.terminal.setRl(
        makeFakeRl({
          question: () => {
            awaitingDuringQuestion = getState().terminal.isAwaitingMessage;
            return Promise.resolve("hello");
          },
        }),
      );

      const result = await resolveNextInput({ isFirstInput: true });

      assert.deepStrictEqual(
        {
          result,
          awaitingDuringQuestion,
          awaitingAfter: getState().terminal.isAwaitingMessage,
        },
        {
          result: { type: "input", value: "hello" },
          awaitingDuringQuestion: true,
          awaitingAfter: false,
        },
      );
    });

    describe("editor input", () => {
      it("runs the shell for an editor draft that starts with a bang", async () => {
        actions.config.setEditOnType(true);
        actions.terminal.setIsAwaitingMessage(true);
        actions.terminal.setEditorInputValue("!echo hi\n");
        const { spawned, spawnArgs } = mockUserInputSpawn();
        const getWrites = mockStdoutWrites();

        const result = await resolveNextInput({ isFirstInput: false });

        assert.deepStrictEqual(
          {
            result,
            spawned,
            spawnArgs,
            stdout: getWrites(),
            transcript: getState().conversation.transcript,
          },
          {
            result: { type: "none" },
            spawned: ["/bin/zsh"],
            spawnArgs: [["-i", "+m", "-c", "echo hi"]],
            stdout: [
              `${BLUE}${BOLD}$${BOLD_RESET}${RESET}${GREY} echo hi${RESET}\n`,
            ],
            transcript: [],
          },
        );
      });

      it("keeps a multi-line editor draft that starts with a bang as a message", async () => {
        actions.terminal.setEditorInputValue("!echo hi\nthere\n");

        const result = await resolveNextInput({ isFirstInput: false });

        assert.deepStrictEqual(
          { result, transcript: getState().conversation.transcript },
          {
            result: { type: "input", value: "!echo hi\nthere\n" },
            transcript: [
              { timestamp: 0, role: "user", message: "!echo hi\nthere\n" },
            ],
          },
        );
      });

      it("runs a queued shell draft after the message in front of it", async () => {
        actions.terminal.setEditorInputValue("hello\n..\n!echo hi\n");
        const { spawned } = mockUserInputSpawn();

        const first = await resolveNextInput({ isFirstInput: false });
        const second = await resolveNextInput({ isFirstInput: false });

        assert.deepStrictEqual(
          { first, second, spawned },
          {
            first: { type: "input", value: "hello\n" },
            second: { type: "none" },
            spawned: ["/bin/zsh"],
          },
        );
      });

      it("consumes an editor draft typed during API loading on the next input", async () => {
        const harness = setupKeypressTests();
        try {
          actions.abortControllers.setQuestion(null);
          actions.abortControllers.setApiStream(new AbortController());
          Object.defineProperty(harness.rl, "line", { value: "t" });
          mockEditorSpawn(() => {
            testFs.writeFile("/tmp/lasso-test-uuid.txt", "saved draft");
          });

          harness.emitKey({ name: "t" });
          await harness.flush();
          actions.abortControllers.setApiStream(null);

          const result = await resolveNextInput({ isFirstInput: false });

          assert.deepStrictEqual(
            {
              result,
              editorInputValue: getState().terminal.editorInputValue,
            },
            {
              result: { type: "input", value: "saved draft" },
              editorInputValue: null,
            },
          );
        } finally {
          harness.cleanup();
        }
      });

      it("returns editor input value when set and clears it", async () => {
        actions.terminal.setEditorInputValue("editor content");
        const result = await resolveNextInput({ isFirstInput: false });
        assert.deepStrictEqual(result, {
          type: "input",
          value: "editor content",
        });
        assert.strictEqual(getState().terminal.editorInputValue, null);
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "editor content" },
        ]);
      });

      it("runs the shell for shell-like editor input", async () => {
        const { spawned, spawnArgs } = mockUserInputSpawn();
        actions.terminal.setEditorInputValue("!echo hello");

        const result = await resolveNextInput({ isFirstInput: false });

        assert.deepStrictEqual(
          {
            result,
            spawned,
            spawnArgs,
            transcript: getState().conversation.transcript,
          },
          {
            result: { type: "none" },
            spawned: ["/bin/zsh"],
            spawnArgs: [["-i", "+m", "-c", "echo hello"]],
            transcript: [],
          },
        );
      });

      it("returns the first queued editor message and keeps the rest for the next iteration", async () => {
        actions.terminal.setEditorInputValue(`first
..
second
`);
        const result = await resolveNextInput({ isFirstInput: false });
        assert.deepStrictEqual(result, { type: "input", value: "first\n" });
        assert.strictEqual(getState().terminal.editorInputValue, "second\n");
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "first\n" },
        ]);
      });

      it("sends a queued message into the session a switch moved to", async () => {
        actions.terminal.setEditorInputValue("queued\n");
        actions.conversation.setMessages([{ role: "user", content: "old" }]);
        mockSessionId("new-session-id");
        mock.method(Date, "now", () => 5_000);

        newCommand();

        assert.deepStrictEqual(
          await resolveNextInput({ isFirstInput: false }),
          {
            type: "input",
            value: "queued\n",
          },
        );
        assert.strictEqual(getState().session.sessionId, "new-session-id");
        assert.strictEqual(getState().session.startedAt, 5_000);
        assert.deepStrictEqual(loadSessionHistory("new-session-id"), {
          messages: [],
          summaries: [],
          transcript: [{ timestamp: 5_000, role: "user", message: "queued\n" }],
        });
        assert.deepStrictEqual(getState().conversation.messages, []);
      });

      it("drains queued editor messages across iterations", async () => {
        actions.terminal.setEditorInputValue(`first
..
second
`);
        assert.deepStrictEqual(
          await resolveNextInput({ isFirstInput: false }),
          { type: "input", value: "first\n" },
        );
        assert.deepStrictEqual(
          await resolveNextInput({ isFirstInput: false }),
          { type: "input", value: "second\n" },
        );
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });
    });

    describe("resolves user input", () => {
      it("returns trimmed user input", async () => {
        mock.method(getTestRl(), "question", () =>
          Promise.resolve("  hello  "),
        );
        const result = await resolveNextInput({ isFirstInput: false });
        assert.deepStrictEqual(result, { type: "input", value: "hello" });
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
        ]);
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "  hello  " },
        ]);
      });

      it("executes shell input and waits for the command to exit", async () => {
        const { spawned } = mockUserInputSpawn();
        mock.method(getTestRl(), "question", () =>
          Promise.resolve("!echo hello"),
        );

        const result = await resolveNextInput({ isFirstInput: false });

        assert.deepStrictEqual(result, { type: "none" });
        assert.deepStrictEqual(spawned, ["/bin/zsh"]);
        assert.strictEqual(getState().abortControllers.executeUserInput, null);
      });
    });

    describe("handles errors and aborts", () => {
      it("returns none and prints error on non-abort error", async () => {
        mock.method(getTestRl(), "question", () =>
          Promise.reject(new Error("read failed")),
        );
        const result = await resolveNextInput({ isFirstInput: false });
        assert.deepStrictEqual(result, { type: "none" });
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
          `${RED}‼ read failed${RESET}\n`,
        ]);
      });

      it("runs a shell draft that aborted the question for the editor", async () => {
        const { spawned } = mockUserInputSpawn();
        mockAbortableQuestion();
        actions.terminal.setEditorInputValue("!echo hello");

        const inputPromise = resolveNextInput({ isFirstInput: false });
        cancelPendingQuestionForEditor();

        const result = await inputPromise;
        assert.deepStrictEqual(
          {
            result,
            editorInputValue: getState().terminal.editorInputValue,
            transcript: getState().conversation.transcript,
            spawned,
          },
          {
            result: { type: "none" },
            editorInputValue: null,
            transcript: [],
            spawned: ["/bin/zsh"],
          },
        );
      });

      it("returns none without asking to exit when mail cancels the question", async () => {
        mockProcessExit();
        mockAbortableQuestion(["yes"]);

        const inputPromise = resolveNextInput({ isFirstInput: false });
        cancelPendingQuestionForMail();

        assert.deepStrictEqual(await inputPromise, { type: "none" });
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });
    });

    describe("exiting", () => {
      it("exits on abort during exit confirmation", async () => {
        mockProcessExit();
        const rl = setupSigIntPrompt();

        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");
        await flushPromises();
        rl.emit("SIGINT");

        await assert.rejects(inputPromise, /process.exit called/);
      });

      it("drops the exit confirmation when mail cancels it", async () => {
        mockProcessExit();
        const rl = setupSigIntPrompt();

        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");
        await flushPromises();
        cancelPendingQuestionForMail();

        assert.deepStrictEqual(await inputPromise, { type: "none" });
      });

      it("returns none when user declines exit confirmation", async () => {
        const rl = setupSigIntPrompt(["n"]);

        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");

        assert.deepStrictEqual(await inputPromise, { type: "none" });
      });

      it("exits when user confirms exit confirmation", async () => {
        mockProcessExit();
        const rl = setupSigIntPrompt(["yes"]);

        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");

        await assert.rejects(inputPromise, /process.exit called/);
      });

      it("exits without the fork hint when the session has no history", async () => {
        mock.restoreAll();
        setupTestContext({ now: 42_000 });
        getWrites = mockStdoutWrites();
        mockProcessExit();
        const intervalCallbacks = mockSetInterval();
        mockClearInterval(intervalCallbacks);
        startLoadingState();
        assert.strictEqual(isLoadingStateActive(), true);
        const rl = setupSigIntPrompt(["yes"]);
        actions.terminal.resetStdout();
        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");
        await assert.rejects(inputPromise, /process.exit called/);
        assert.strictEqual(isLoadingStateActive(), false);
        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });

      it("prints the fork hint when exiting a session with history", async () => {
        mock.restoreAll();
        setupTestContext({ now: 42_000 });
        getWrites = mockStdoutWrites();
        mockProcessExit();
        insertSessionHistoryMessages({
          sessionId: "test-uuid",
          startedAt: 42_000,
          messages: [{ role: "user", content: "hello" }],
          transcript: [],
        });
        const rl = setupSigIntPrompt(["yes"]);
        actions.terminal.resetStdout();
        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");

        await assert.rejects(inputPromise, /process.exit called/);

        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
          `${BLUE}Fork this session with /fork test-uuid${RESET}\n`,
          "\n",
        ]);
      });

      it("exits on ctrl-d when readline closes", async () => {
        mock.restoreAll();
        setupTestContext({ now: 42_000 });
        getWrites = mockStdoutWrites();
        mockProcessExit();
        const rl = setupSigIntPrompt([
          makeErrnoError("ERR_USE_AFTER_CLOSE", "readline was closed"),
        ]);
        actions.terminal.resetStdout();
        const inputPromise = resolveNextInput({ isFirstInput: false });
        rl.emit("SIGINT");

        await assert.rejects(inputPromise, /process.exit called/);

        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });

      it("exits when the prompt fails after readline closed", async () => {
        mock.restoreAll();
        setupTestContext({ now: 42_000 });
        getWrites = mockStdoutWrites();
        mockProcessExit();
        actions.terminal.setRl(makeFakeRl());
        actions.terminal.resetStdout();
        mockReadlineQuestionResults([
          makeErrnoError("ERR_USE_AFTER_CLOSE", "readline was closed"),
        ]);

        await assert.rejects(
          resolveNextInput({ isFirstInput: false }),
          /process.exit called/,
        );

        assert.deepStrictEqual(getWrites(), [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });
    });
  });

  describe("mail turns", () => {
    beforeEach(() => {
      mock.method(Date, "now", () => 1_000);
      registerSession("test-uuid");
    });

    it("wakes the session with no input and prints no mail at the prompt", async () => {
      const { rl, input, callbacks } = setupMailWait();
      const getMailWrites = mockStdoutWrites({ includeSpinnerFrames: true });

      const wakePromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      sendTestMail();
      pollNow(callbacks);

      assert.deepStrictEqual(await wakePromise, { type: "wake" });
      const writes = getMailWrites().map((write) =>
        Buffer.isBuffer(write) ? write.toString() : write,
      );
      assert.deepStrictEqual(
        writes.filter((write) => write.includes("⚑")),
        [],
      );

      const nextInputPromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      input.write("typed by user\n");

      assert.deepStrictEqual(
        await withDeadline(nextInputPromise, stillWaiting, 1_000),
        { type: "input", value: "typed by user" },
      );
      rl.close();
    });

    it("erases the Input fence when mail wins the race", async () => {
      const { rl, callbacks } = setupMailWait();
      const getWrites = mockStdoutWrites();

      const wakePromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      sendTestMail();
      pollNow(callbacks);

      assert.deepStrictEqual(await wakePromise, { type: "wake" });
      assert.deepStrictEqual(
        getWrites().filter((write) => !Buffer.isBuffer(write)),
        [
          "\n",
          `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
          "\x1b[1A\x1b[0J\x1b[1A\x1b[0J",
        ],
      );
      assert.strictEqual(getState().terminal.canErasePromptFence, false);
      rl.close();
    });

    it("stops the fence from being erased once the user answers it", async () => {
      const { rl, input } = setupMailWait();
      const getWrites = mockStdoutWrites();

      const inputPromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      input.write("typed by user\n");

      assert.deepStrictEqual(
        await withDeadline(inputPromise, stillWaiting, 1_000),
        { type: "input", value: "typed by user" },
      );
      assert.deepStrictEqual(
        getWrites().filter((write) => !Buffer.isBuffer(write)),
        ["\n", `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`],
      );
      assert.strictEqual(getState().terminal.canErasePromptFence, false);
      rl.close();
    });

    it("leaves the wake waiting while the user is typing", async () => {
      const { rl, input, callbacks } = setupMailWait();

      const wakePromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      input.write("half typed");
      await flushPromises();
      sendTestMail();
      pollNow(callbacks);

      assert.strictEqual(
        await withDeadline(wakePromise, stillWaiting, 100),
        stillWaiting,
      );

      input.write("\n");
      assert.deepStrictEqual(
        await withDeadline(wakePromise, stillWaiting, 1_000),
        { type: "input", value: "half typed" },
      );

      const nextWakePromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      pollNow(callbacks);

      assert.deepStrictEqual(
        await withDeadline(nextWakePromise, stillWaiting, 1_000),
        { type: "wake" },
      );
      rl.close();
    });

    it("leaves the wake waiting while the terminal is loaned", async () => {
      const { rl, callbacks } = setupMailWait();
      const { handoff, endHandoff } = startDeferredHandoff();

      const wakePromise = resolveNextInput({ isFirstInput: false });
      await flushPromises();
      sendTestMail();
      pollNow(callbacks);

      assert.strictEqual(
        await withDeadline(wakePromise, stillWaiting, 100),
        stillWaiting,
      );

      endHandoff();
      await handoff;
      pollNow(callbacks);

      assert.deepStrictEqual(
        await withDeadline(wakePromise, stillWaiting, 1_000),
        { type: "wake" },
      );
      rl.close();
    });
  });

  describe("editor pane tick", () => {
    it("keeps counting across a /new", async () => {
      actions.terminal.setRl(makeFakeRl({ line: "" }));
      actions.terminal.setEditorPaneId("%4");
      testProcessEnv._set("TMUX_PANE", "%3");
      testProcessEnv._set("EDITOR", "nvim");
      const calls = mockEditorInPane([null, null]);

      await spawnAndReadEditorContent();
      newCommand();
      await spawnAndReadEditorContent();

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
        [
          "respawn-pane",
          "-k",
          "-t",
          "%4",
          "trap 'tmux wait-for -S lasso-editor-4-2' HUP; nvim '/tmp/lasso-test-uuid.txt'; tmux wait-for -S lasso-editor-4-2; trap '' INT QUIT; exec tail -f /dev/null",
        ],
        ["select-pane", "-t", "%4"],
        ["wait-for", "lasso-editor-4-2"],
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
  });

  describe("parseInputFromEditor", () => {
    describe("splits on the delimiter", () => {
      it("splits a draft queued in the editor pane", async () => {
        actions.terminal.setRl(makeFakeRl({ line: "" }));
        actions.terminal.setEditorPaneId("%4");
        testProcessEnv._set("TMUX_PANE", "%3");
        testProcessEnv._set("EDITOR", "nvim");
        mockEditorInPane(["first\n..\nsecond\n"]);

        await spawnAndReadEditorContent();

        assert.deepStrictEqual(
          [parseInputFromEditor(), parseInputFromEditor()],
          ["first\n", "second\n"],
        );
      });

      it("records no transcript entry for a shell draft", () => {
        actions.terminal.setEditorInputValue("!echo hi\n");

        const result = parseInputFromEditor();

        assert.deepStrictEqual(
          { result, transcript: getState().conversation.transcript },
          { result: "!echo hi\n", transcript: [] },
        );
      });

      it("returns the whole editor value and clears it when no delimiter is present", () => {
        actions.terminal.setEditorInputValue("editor content");
        const result = parseInputFromEditor();
        assert.strictEqual(result, "editor content");
        assert.strictEqual(getState().terminal.editorInputValue, null);
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "editor content" },
        ]);
      });

      it("splits on a whole delimiter line, returns the first message, and keeps the rest", () => {
        actions.terminal.setEditorInputValue(`first
..
second
..
third
`);
        const result = parseInputFromEditor();
        assert.strictEqual(result, "first\n");
        assert.strictEqual(
          getState().terminal.editorInputValue,
          `second
..
third
`,
        );
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "first\n" },
        ]);
      });

      it("returns queued messages one per call until the queue is drained", () => {
        actions.terminal.setEditorInputValue(`first
..
second
..
third
`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(parseInputFromEditor(), "second\n");
        assert.strictEqual(parseInputFromEditor(), "third\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("splits on a delimiter line on the first line", () => {
        actions.terminal.setEditorInputValue(`..
second
`);
        assert.strictEqual(parseInputFromEditor(), "second\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("filters empty parts around the delimiter", () => {
        actions.terminal.setEditorInputValue(`..
msg
..
`);
        const result = parseInputFromEditor();
        assert.strictEqual(result, "msg\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("drops a blank line that follows a delimiter", () => {
        actions.terminal.setEditorInputValue(`first
..

`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "first\n" },
        ]);
      });

      it("drops a blank line between queued messages", () => {
        actions.terminal.setEditorInputValue(`first
..

..
second
`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(parseInputFromEditor(), "second\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "first\n" },
          { timestamp: 0, role: "user", message: "second\n" },
        ]);
      });

      it("returns null when a delimiter is followed only by a blank line", () => {
        actions.terminal.setEditorInputValue(`..

`);
        assert.strictEqual(parseInputFromEditor(), null);
        assert.strictEqual(getState().terminal.editorInputValue, null);
        assert.deepStrictEqual(getState().conversation.transcript, []);
      });

      it("returns null when the editor value is nothing but a delimiter", () => {
        actions.terminal.setEditorInputValue(`..
`);
        assert.strictEqual(parseInputFromEditor(), null);
        assert.strictEqual(getState().terminal.editorInputValue, null);
        assert.deepStrictEqual(getState().conversation.transcript, []);
      });

      it("keeps a leading blank line inside a message that survives", () => {
        actions.terminal.setEditorInputValue(`first
..

second
`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(parseInputFromEditor(), `\nsecond\n`);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("drops a chunk that is only blank lines", () => {
        for (const blankChunk of [`\n\n`, `   \n`]) {
          actions.terminal.setEditorInputValue(`first
..
${blankChunk}`);
          assert.strictEqual(parseInputFromEditor(), "first\n");
          assert.strictEqual(getState().terminal.editorInputValue, null);
        }
      });

      it("returns null when the editor value is nothing but delimiters", () => {
        actions.terminal.setEditorInputValue(`..
..
`);
        assert.strictEqual(parseInputFromEditor(), null);
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("splits on a delimiter line with surrounding whitespace", () => {
        actions.terminal.setEditorInputValue(`first
  ..  
second
`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(parseInputFromEditor(), "second\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("keeps a last message that has no trailing newline", () => {
        actions.terminal.setEditorInputValue(`a
..
b
..
c`);
        assert.strictEqual(parseInputFromEditor(), "a\n");
        assert.strictEqual(
          getState().terminal.editorInputValue,
          `b
..
c`,
        );
        assert.strictEqual(parseInputFromEditor(), "b\n");
        assert.strictEqual(parseInputFromEditor(), "c");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("does not split mid-word", () => {
        actions.terminal.setEditorInputValue(`check the config will
load fine
`);
        assert.strictEqual(
          parseInputFromEditor(),
          "check the config will\nload fine\n",
        );
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });
    });

    describe("splits slash commands", () => {
      it("drops a blank line before a slash command", () => {
        actions.content.setSlashCommands([makeSlashCommand()]);
        actions.terminal.setEditorInputValue(`\n/cwd\n`);
        assert.strictEqual(parseInputFromEditor(), "/cwd\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });

      it("splits slash command lines into their own messages", () => {
        actions.content.setSlashCommands([makeSlashCommand()]);
        actions.terminal.setEditorInputValue(`message 2
/cwd
`);
        assert.strictEqual(parseInputFromEditor(), "message 2\n");
        assert.strictEqual(getState().terminal.editorInputValue, "/cwd\n");
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "user", message: "message 2\n" },
        ]);
      });

      it("keeps the user's internal newlines when a command splits multi-line text", () => {
        actions.content.setSlashCommands([makeSlashCommand()]);
        actions.terminal.setEditorInputValue(`line one
line two
/cwd
line three
`);
        assert.strictEqual(parseInputFromEditor(), "line one\nline two\n");
        assert.strictEqual(
          getState().terminal.editorInputValue,
          `/cwd
..
line three
`,
        );
      });

      it("keeps arguments on the slash command line intact", () => {
        actions.content.setSlashCommands([makeSlashCommand()]);
        actions.terminal.setEditorInputValue(`context
/cwd /some/path
`);
        assert.strictEqual(parseInputFromEditor(), "context\n");
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "/cwd /some/path\n",
        );
      });

      it("returns the slash command when it is the first message", () => {
        actions.content.setSlashCommands([makeSlashCommand()]);
        actions.terminal.setEditorInputValue(`/cwd
rest`);
        assert.strictEqual(parseInputFromEditor(), "/cwd\n");
        assert.strictEqual(getState().terminal.editorInputValue, "rest");
      });

      it("splits multiple slash commands within a single chunk", () => {
        actions.content.setSlashCommands([
          makeSlashCommand("cwd"),
          makeSlashCommand("pwd"),
        ]);
        actions.terminal.setEditorInputValue(`first
/cwd
second
/pwd
`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(
          getState().terminal.editorInputValue,
          `/cwd
..
second
..
/pwd
`,
        );
      });

      it("returns queued slash commands one per call until the queue is drained", () => {
        actions.content.setSlashCommands([
          makeSlashCommand("cwd"),
          makeSlashCommand("pwd"),
        ]);
        actions.terminal.setEditorInputValue(`first
..
/cwd
..
/pwd
`);
        assert.strictEqual(parseInputFromEditor(), "first\n");
        assert.strictEqual(parseInputFromEditor(), "/cwd\n");
        assert.strictEqual(parseInputFromEditor(), "/pwd\n");
        assert.strictEqual(getState().terminal.editorInputValue, null);
      });
    });
  });
});

describe("pollUntilHandoffEnds", () => {
  beforeEach(() => {
    setupTestContext();
  });

  it("resolves at once when no handoff is live", async () => {
    const timeouts = mockSetTimeout();

    const result = await pollUntilHandoffEnds();

    assert.deepStrictEqual(
      { result, delays: timeouts.map((timeout) => timeout.delay) },
      { result: undefined, delays: [] },
    );
  });

  it("waits until a live handoff ends", async () => {
    const timeouts = mockSetTimeout();
    const { handoff, endHandoff } = startDeferredHandoff();
    let isPolled = false;
    const polled = pollUntilHandoffEnds().then(() => {
      isPolled = true;
    });

    await flushPromises();

    assert.deepStrictEqual(
      { isPolled, delays: timeouts.map((timeout) => timeout.delay) },
      { isPolled: false, delays: [100] },
    );

    endHandoff();
    await handoff;
    await fireTimeout(timeouts[0]);
    await polled;

    assert.strictEqual(isPolled, true);
  });
});
