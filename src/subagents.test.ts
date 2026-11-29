import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { buildSubagentCommand, launchSubagent } from "./subagents.ts";
import { stopAllProcesses } from "./supervisor.ts";
import {
  mockBackgroundSpawn,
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
          buildSubagentCommand({ model: "test-model", readOnly: false }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --headless --wait-for-mail --model 'test-model'",
        );
      });

      it("passes --read-only for a read-only task", () => {
        assert.strictEqual(
          buildSubagentCommand({ model: "test-model", readOnly: true }),
          "'/usr/local/bin/node' '/repo/src/index.ts' --headless --wait-for-mail --model 'test-model' --read-only",
        );
      });
    });

    it("runs the binary directly as a compiled binary", () => {
      mockSubagentPaths({
        execPath: "/usr/local/bin/lasso",
        scriptPath: "/usr/local/bin/lasso",
      });

      assert.strictEqual(
        buildSubagentCommand({ model: "test-model", readOnly: false }),
        "'/usr/local/bin/lasso' --headless --wait-for-mail --model 'test-model'",
      );
    });
  });

  describe("launchSubagent", () => {
    it("starts a headless child with the coordinated task on stdin", () => {
      const { spawnCalls, children } = mockBackgroundSpawn();
      mockSubagentPaths({
        execPath: "/usr/local/bin/node",
        scriptPath: "/repo/src/index.ts",
      });

      const id = launchSubagent({
        prompt: "port the parser",
        model: "test-model",
        readOnly: true,
      });

      assert.strictEqual(id, "1");
      assert(children[0] !== undefined);
      assert.deepStrictEqual(spawnCalls, [
        {
          command:
            "'/usr/local/bin/node' '/repo/src/index.ts' --headless --wait-for-mail --model 'test-model' --read-only",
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
      assert.deepStrictEqual(children[0].stdin.writes, [
        "You are a non-blocking subagent. Before you change any file, send mail to your parent session announcing the files you intend to change. Read your inbox before touching a file another subagent has announced.\n\nport the parser",
      ]);
      assert.strictEqual(children[0].stdin.ended, true);
    });
  });
});
