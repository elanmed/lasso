import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  buildSubagentCommand,
  launchSubagent,
  listSubagents,
} from "./subagents.ts";
import { getSubagentPrompt } from "./prompts.ts";
import { actions } from "./state.ts";
import { listNewMail } from "./storage.ts";
import { stopAllProcesses } from "./supervisor.ts";
import {
  addSessionRow,
  BOLD,
  BOLD_RESET,
  mockBackgroundSpawn,
  mockSessionId,
  mockShortId,
  mockFailingDatabase,
  mockSubagentPaths,
  setupTestContext,
  startBackgroundProcess,
} from "./test-helpers.ts";

describe("subagents", () => {
  beforeEach(() => {
    setupTestContext();
    stopAllProcesses();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe("buildSubagentCommand", () => {
    describe("from source", () => {
      beforeEach(() => {
        mockSubagentPaths({
          execPath: "/usr/local/bin/node",
          scriptPath: "/repo/src/index.ts",
        });
      });

      it("runs the headless entry point through the node binary", () => {
        assert.strictEqual(
          buildSubagentCommand({
            config: { model: "test-model" },
            readOnly: false,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model'",
        );
      });

      it("passes --readOnly for a read-only task", () => {
        assert.strictEqual(
          buildSubagentCommand({
            config: { model: "test-model" },
            readOnly: true,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --readOnly --model 'test-model'",
        );
      });

      it("passes each config entry as a flag of its own name", () => {
        assert.strictEqual(
          buildSubagentCommand({
            config: {
              model: "test-model",
              apiKeyEnv: "ANTHROPIC_KEY",
              reasoning: "high",
            },
            readOnly: false,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model' --apiKeyEnv 'ANTHROPIC_KEY' --reasoning 'high'",
        );
      });

      it("takes a string entry verbatim rather than as YAML", () => {
        assert.strictEqual(
          buildSubagentCommand({
            config: { model: "test-model", apiKeyEnv: "yes" },
            readOnly: false,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model' --apiKeyEnv 'yes'",
        );
      });

      it("passes a structured entry as one shell-quoted token", () => {
        assert.strictEqual(
          buildSubagentCommand({
            config: {
              model: "test-model",
              mcps: { fs: { type: "stdio", command: "node" } },
            },
            readOnly: false,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model' --mcps 'fs:\n  type: stdio\n  command: node'",
        );
      });

      it("passes a spend tracking entry as a --spendTracking flag", () => {
        assert.strictEqual(
          buildSubagentCommand({
            config: {
              model: "test-model",
              spendTracking: { window: "60m", dollarLimit: 10 },
            },
            readOnly: false,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model' --spendTracking 'window: 60m\ndollarLimit: 10'",
        );
      });

      it("keeps the command shape when the config is empty", () => {
        assert.strictEqual(
          buildSubagentCommand({ config: {}, readOnly: false }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen",
        );
      });
    });

    it("runs the binary directly as a compiled binary", () => {
      mockSubagentPaths({
        execPath: "/usr/local/bin/lasso",
        scriptPath: "/usr/local/bin/lasso",
      });

      assert.strictEqual(
        buildSubagentCommand({
          config: { model: "test-model" },
          readOnly: false,
        }),
        "'/usr/local/bin/lasso' --mode listen --model 'test-model'",
      );
    });
  });

  describe("listSubagents", () => {
    it("joins this session's child rows with their supervised processes", () => {
      addSessionRow({
        sessionId: "child-with-process",
        cwd: "/child",
        startedAt: 1_000,
        lastAliveAt: 1_500,
        parentSessionId: "test-uuid",
        prompt: "port the parser",
        isReadOnly: true,
        pid: 4_242,
      });
      addSessionRow({
        sessionId: "child-without-process",
        cwd: "/other-child",
        startedAt: 1_100,
        lastAliveAt: 1_400,
        parentSessionId: "test-uuid",
        prompt: "draft the docs",
        pid: 4_243,
      });
      addSessionRow({
        sessionId: "someone-elses-child",
        cwd: "/elsewhere",
        startedAt: 1_200,
        lastAliveAt: 1_600,
        parentSessionId: "other-parent",
        pid: 4_244,
      });
      mockBackgroundSpawn();
      startBackgroundProcess("node child.js", { kind: "subagent" });
      mock.method(Date, "now", () => 2_000);

      assert.deepStrictEqual(listSubagents(), [
        {
          sessionId: "child-with-process",
          cwd: "/child",
          parentSessionId: "test-uuid",
          lastAliveAt: 1_500,
          isAlive: true,
          isSelf: false,
          prompt: "port the parser",
          isReadOnly: true,
          unreadMailCount: 0,
          process: {
            pid: 4_242,
            startedAt: 0,
            isRunning: true,
            exitCode: null,
          },
        },
        {
          sessionId: "child-without-process",
          cwd: "/other-child",
          parentSessionId: "test-uuid",
          lastAliveAt: 1_400,
          isAlive: true,
          isSelf: false,
          prompt: "draft the docs",
          isReadOnly: false,
          unreadMailCount: 0,
          process: null,
        },
      ]);
    });

    it("returns null when the registry cannot be read", () => {
      mockFailingDatabase();

      assert.strictEqual(listSubagents(), null);
    });
  });

  describe("launchSubagent", () => {
    it("returns null when the child cannot be started", () => {
      mockBackgroundSpawn({ withPid: false });
      mockSubagentPaths();

      const result = launchSubagent({
        prompt: "port the parser",
        config: { model: "test-model" },
        readOnly: false,
      });

      assert.strictEqual(result, null);
    });

    it("mails the parent when the child exits on its own", () => {
      addSessionRow({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 0,
        lastAliveAt: 0,
        parentSessionId: null,
      });
      const { children } = mockBackgroundSpawn();
      mockSubagentPaths();
      launchSubagent({
        prompt: "port the parser",
        config: { model: "test-model" },
        readOnly: false,
      });

      children[0]?.emit("exit", 1, null);

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          recipients: ["test-uuid"],
          body: `Subagent ${BOLD}test-uuid${BOLD_RESET} (pid 4242) exited with code 1.`,
          createdAt: 0,
        },
      ]);
    });

    it("gives the child a drawn session id rather than the random token", () => {
      const { spawnCalls } = mockBackgroundSpawn();
      mockSubagentPaths({
        execPath: "/usr/local/bin/node",
        scriptPath: "/repo/src/index.ts",
      });
      mockShortId("random-token");
      mockSessionId("amber-tiger-lantern");

      const id = launchSubagent({
        prompt: "port the parser",
        config: { model: "test-model" },
        readOnly: false,
      });

      assert.deepStrictEqual(
        id,
        '{"pid":4242,"sessionId":"amber-tiger-lantern"}',
      );
      assert.deepStrictEqual(spawnCalls, [
        {
          command:
            "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model'",
          options: {
            shell: "/bin/bash",
            detached: true,
            cleanup: false,
            buffer: false,
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              LASSO_API_KEY: "api-key",
              LASSO_PARENT_SESSION_ID: "test-uuid",
              LASSO_SESSION_ID: "amber-tiger-lantern",
              LASSO_TASK: "port the parser",
            },
            reject: false,
          },
        },
      ]);
    });

    it("forwards nothing the parent resolved for itself", () => {
      const { spawnCalls } = mockBackgroundSpawn();
      mockSubagentPaths({
        execPath: "/usr/local/bin/node",
        scriptPath: "/repo/src/index.ts",
      });
      actions.config.setApiKeyEnv("PARENT_KEY");
      actions.config.setReasoning("high");
      actions.config.setModel("parent-model");
      actions.config.setSubagentModels(["test-model"]);

      launchSubagent({
        prompt: "port the parser",
        config: { model: "test-model" },
        readOnly: false,
      });

      assert.deepStrictEqual(
        spawnCalls.map((call) => call.command),
        [
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model'",
        ],
      );
      assert.deepStrictEqual(
        spawnCalls.map((call) => Object.keys(call.options.env ?? {})),
        [
          [
            "LASSO_API_KEY",
            "LASSO_PARENT_SESSION_ID",
            "LASSO_SESSION_ID",
            "LASSO_TASK",
          ],
        ],
      );
    });

    it("spawns the child with every config entry it was given", () => {
      const { spawnCalls } = mockBackgroundSpawn();
      mockSubagentPaths({
        execPath: "/usr/local/bin/node",
        scriptPath: "/repo/src/index.ts",
      });

      launchSubagent({
        prompt: "port the parser",
        config: {
          model: "test-model",
          apiKeyEnv: "ANTHROPIC_KEY",
          sdkProvider: "anthropic",
        },
        readOnly: false,
      });

      assert.deepStrictEqual(
        spawnCalls.map((call) => call.command),
        [
          "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --model 'test-model' --apiKeyEnv 'ANTHROPIC_KEY' --sdkProvider 'anthropic'",
        ],
      );
    });

    it("starts a headless child with the coordinated task on stdin", () => {
      const { spawnCalls, children } = mockBackgroundSpawn();
      mockSubagentPaths({
        execPath: "/usr/local/bin/node",
        scriptPath: "/repo/src/index.ts",
      });

      const id = launchSubagent({
        prompt: "port the parser",
        config: { model: "test-model" },
        readOnly: true,
      });

      assert.strictEqual(id, '{"pid":4242,"sessionId":"test-uuid"}');
      assert(children[0] !== undefined);
      assert.deepStrictEqual(spawnCalls, [
        {
          command:
            "'/usr/local/bin/node' '/repo/src/index.ts' --mode listen --readOnly --model 'test-model'",
          options: {
            shell: "/bin/bash",
            detached: true,
            cleanup: false,
            buffer: false,
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              LASSO_API_KEY: "api-key",
              LASSO_PARENT_SESSION_ID: "test-uuid",
              LASSO_SESSION_ID: "test-uuid",
              LASSO_TASK: "port the parser",
            },
            reject: false,
          },
        },
      ]);
      assert.strictEqual(children[0].stdin.ended, true);
      assert.deepStrictEqual(children[0].stdin.writes, [
        getSubagentPrompt({
          access: "read-only",
          mcpClients: {},
          parentSessionId: "test-uuid",
          task: "port the parser",
        }),
      ]);
    });
  });
});
