import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  buildSubagentCommand,
  launchNonBlockingSubagent,
  runSubagentTask,
} from "./subagents.ts";
import { childProcessDeps } from "./deps.ts";
import { getSubagentPrompt } from "./prompts.ts";
import { stopAllProcesses } from "./supervisor.ts";
import {
  mockBackgroundSpawn,
  mockProcessKill,
  mockSetTimeout,
  mockSubagentPaths,
  setupTestContext,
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
            model: "test-model",
            mode: "non-blocking",

            readOnly: false,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --headless --wait-for-mail --silent --model 'test-model'",
        );
      });

      it("passes --read-only for a read-only task", () => {
        assert.strictEqual(
          buildSubagentCommand({
            model: "test-model",
            mode: "non-blocking",

            readOnly: true,
          }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --headless --wait-for-mail --silent --model 'test-model' --read-only",
        );
      });
    });

    it("omits --wait-for-mail for a blocking subagent", () => {
      mockSubagentPaths();

      assert.strictEqual(
        buildSubagentCommand({
          model: "test-model",
          mode: "blocking",

          readOnly: false,
        }),
        "'/usr/local/bin/lasso' --headless --model 'test-model' --blocking",
      );
    });

    it("runs the binary directly as a compiled binary", () => {
      mockSubagentPaths({
        execPath: "/usr/local/bin/lasso",
        scriptPath: "/usr/local/bin/lasso",
      });

      assert.strictEqual(
        buildSubagentCommand({
          model: "test-model",
          mode: "non-blocking",

          readOnly: false,
        }),
        "'/usr/local/bin/lasso' --headless --wait-for-mail --silent --model 'test-model'",
      );
    });
  });

  describe("launchNonBlockingSubagent", () => {
    it("starts a headless child with the coordinated task on stdin", () => {
      const { spawnCalls, children } = mockBackgroundSpawn();
      mockSubagentPaths({
        execPath: "/usr/local/bin/node",
        scriptPath: "/repo/src/index.ts",
      });

      const id = launchNonBlockingSubagent({
        prompt: "port the parser",
        model: "test-model",
        readOnly: true,
      });

      assert.strictEqual(id, '{"processId":"1","sessionId":"test-uuid"}');
      assert(children[0] !== undefined);
      assert.deepStrictEqual(spawnCalls, [
        {
          command:
            "'/usr/local/bin/node' '/repo/src/index.ts' --headless --wait-for-mail --silent --model 'test-model' --read-only",
          options: {
            shell: "/bin/bash",
            detached: true,
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              LASSO_API_KEY: "api-key",
              LASSO_PARENT_SESSION_ID: "test-uuid",
              LASSO_SESSION_ID: "test-uuid",
            },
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
  describe("runSubagentTask", () => {
    it("returns the stdout of a task that succeeds", async () => {
      const { spawnCalls, children } = mockBackgroundSpawn();
      mockSubagentPaths();

      const result = runSubagentTask({
        prompt: "port the parser",
        model: "test-model",
        readOnly: false,
      });
      assert(children[0] !== undefined);
      children[0].stdout.emit("data", Buffer.from("ported"));
      children[0].emit("exit", 0, null);

      assert.deepStrictEqual(await result, {
        content: "ported",
        isError: false,
      });
      assert.deepStrictEqual(spawnCalls, [
        {
          command:
            "'/usr/local/bin/lasso' --headless --model 'test-model' --blocking",
          options: {
            shell: "/bin/bash",
            detached: true,
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              LASSO_API_KEY: "api-key",
              LASSO_PARENT_SESSION_ID: "test-uuid",
            },
          },
        },
      ]);
      assert.deepStrictEqual(children[0].stdin.writes, ["port the parser"]);
    });

    it("returns the stderr of a task that fails", async () => {
      const { children } = mockBackgroundSpawn();
      mockSubagentPaths();

      const result = runSubagentTask({
        prompt: "port the parser",
        model: "test-model",
        readOnly: false,
      });
      assert(children[0] !== undefined);
      children[0].stderr.emit("data", Buffer.from("boom"));
      children[0].emit("exit", 1, null);

      assert.deepStrictEqual(await result, { content: "boom", isError: true });
    });

    it("stops the process group when the call is aborted", async () => {
      const { children } = mockBackgroundSpawn({ pid: 4_242 });
      const signals = mockProcessKill();
      mockSetTimeout();
      mockSubagentPaths();
      const controller = new AbortController();

      const result = runSubagentTask(
        { prompt: "port the parser", model: "test-model", readOnly: true },
        controller.signal,
      );
      assert(children[0] !== undefined);
      controller.abort();

      assert.deepStrictEqual(signals, [{ pid: -4_242, signal: 15 }]);

      children[0].emit("exit", null, "SIGTERM");
      assert.deepStrictEqual(await result, { content: "", isError: true });
    });

    it("reports a task it could not start", async () => {
      mockBackgroundSpawn({ withPid: false });
      mockSubagentPaths();

      const result = await runSubagentTask({
        prompt: "port the parser",
        model: "test-model",
        readOnly: false,
      });

      assert.deepStrictEqual(result, {
        content: "Failed to start the subagent",
        isError: true,
      });
    });

    it("returns a task error when spawning throws", async () => {
      mock.method(childProcessDeps, "spawn", () => {
        throw new Error("spawn failed");
      });
      mockSubagentPaths();

      const result = await runSubagentTask({
        prompt: "port the parser",
        model: "test-model",
        readOnly: false,
      });

      assert.deepStrictEqual(result, {
        content: "spawn failed",
        isError: true,
      });
    });

    it("stops a task started with an already aborted signal", async () => {
      const { children } = mockBackgroundSpawn({ pid: 4_242 });
      const signals = mockProcessKill();
      mockSetTimeout();
      mockSubagentPaths();
      const controller = new AbortController();
      controller.abort();

      const result = runSubagentTask(
        { prompt: "port the parser", model: "test-model", readOnly: false },
        controller.signal,
      );
      assert(children[0] !== undefined);

      assert.deepStrictEqual(signals, [{ pid: -4_242, signal: 15 }]);

      children[0].emit("exit", null, "SIGTERM");
      assert.deepStrictEqual(await result, { content: "", isError: true });
    });
  });
});
