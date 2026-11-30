import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  appendConversation,
  compactConversation,
  getUnsummarizedMessages,
  projectSummaries,
  resetConversation,
  restoreConversation,
} from "./conversation.ts";
import { actions, getState } from "./state.ts";
import {
  makeErrnoError,
  mockStdoutWrites,
  RESET,
  RED,
  setupTestContext,
  testFs,
} from "./test-helpers.ts";
import { fsDeps } from "./deps.ts";

const sessionDir = "/fake-home/.local/state/lasso/sessions";
const sessionFilePath = `${sessionDir}/session-1234567890000.json`;

describe("conversation", () => {
  beforeEach(() => {
    mock.restoreAll();
    setupTestContext({ now: 1_234_567_890_000 });
    actions.session.setFilePath(sessionFilePath);
  });

  describe("getUnsummarizedMessages", () => {
    it("excludes the messages each summary stands in for", () => {
      const summaryMessage = { role: "assistant", content: "summary" };
      const userMessage = { role: "user", content: "hello" };
      actions.conversation.setMessages([summaryMessage, userMessage]);
      actions.conversation.setSummaries([
        { compacted: "summary", compactedAt: 0, tokens: 1 },
      ]);

      assert.deepStrictEqual(getUnsummarizedMessages(), [userMessage]);

      actions.conversation.setSummaries([]);
      assert.deepStrictEqual(getUnsummarizedMessages(), [
        summaryMessage,
        userMessage,
      ]);
    });
  });

  describe("projectSummaries", () => {
    it("projects each summary into an assistant message", () => {
      assert.deepStrictEqual(
        projectSummaries([
          { compacted: "first", compactedAt: 0, tokens: 1 },
          { compacted: "second", compactedAt: 1, tokens: 2 },
        ]),
        [
          { role: "assistant", content: "first" },
          { role: "assistant", content: "second" },
        ],
      );
    });
  });

  describe("appendConversation", () => {
    it("appends messages and transcript entries and writes the session file", async () => {
      testFs._dirs.add(sessionDir);
      actions.conversation.setMessages([{ role: "user", content: "hi" }]);
      actions.conversation.setSummaries([
        { compacted: "summary", compactedAt: 0, tokens: 1 },
      ]);

      const ok = await appendConversation({
        messages: [{ role: "assistant", content: "reply" }],
        transcript: [{ message: "reply", role: "assistant", timestamp: 7 }],
      });

      assert.strictEqual(ok, true);
      assert.deepStrictEqual(getState().conversation, {
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "reply" },
        ],
        summaries: [{ compacted: "summary", compactedAt: 0, tokens: 1 }],
        transcript: [{ message: "reply", role: "assistant", timestamp: 7 }],
        toolEditDiffs: [],
      });
      assert.equal(
        testFs._files.get(sessionFilePath),
        '{"messages":[{"role":"user","content":"hi"},{"role":"assistant","content":"reply"}],"summaries":[{"compacted":"summary","compactedAt":0,"tokens":1}],"transcript":[{"message":"reply","role":"assistant","timestamp":7}]}',
      );
    });

    it("keeps the messages when only a transcript entry is appended", async () => {
      actions.conversation.setMessages([
        { role: "user", content: "hi" },
        { role: "assistant", content: "reply" },
      ]);

      await appendConversation({
        messages: [],
        transcript: [{ message: "new input", role: "user", timestamp: 7 }],
      });

      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "user", content: "hi" },
        { role: "assistant", content: "reply" },
      ]);
      assert.deepStrictEqual(getState().conversation.transcript, [
        { message: "new input", role: "user", timestamp: 7 },
      ]);
      assert.equal(
        testFs._files.get(sessionFilePath),
        '{"messages":[{"role":"user","content":"hi"},{"role":"assistant","content":"reply"}],"summaries":[],"transcript":[{"message":"new input","role":"user","timestamp":7}]}',
      );
    });
  });

  describe("compactConversation", () => {
    it("replaces the messages and summaries and writes the session file", async () => {
      actions.conversation.setMessages([{ role: "user", content: "old" }]);
      actions.conversation.setTranscript([
        { message: "old input", role: "user", timestamp: 1 },
      ]);

      const ok = await compactConversation({
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "summary", compactedAt: 5, tokens: 2 }],
      });

      assert.strictEqual(ok, true);
      assert.deepStrictEqual(getState().conversation, {
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "summary", compactedAt: 5, tokens: 2 }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
        toolEditDiffs: [],
      });
      assert.equal(
        testFs._files.get(sessionFilePath),
        '{"messages":[{"role":"assistant","content":"summary"},{"role":"user","content":"new"}],"summaries":[{"compacted":"summary","compactedAt":5,"tokens":2}],"transcript":[{"message":"old input","role":"user","timestamp":1}]}',
      );
    });
  });

  describe("resetConversation", () => {
    it("clears the conversation and writes the session file", async () => {
      actions.conversation.setMessages([{ role: "user", content: "hi" }]);
      actions.conversation.setSummaries([
        { compacted: "summary", compactedAt: 0, tokens: 1 },
      ]);
      actions.conversation.setTranscript([
        { message: "hi", role: "user", timestamp: 1 },
      ]);

      const ok = await resetConversation();

      assert.strictEqual(ok, true);
      assert.deepStrictEqual(getState().conversation, {
        messages: [],
        summaries: [],
        transcript: [],
        toolEditDiffs: [],
      });
      assert.equal(
        testFs._files.get(sessionFilePath),
        '{"messages":[],"summaries":[],"transcript":[]}',
      );
    });
  });

  describe("restoreConversation", () => {
    it("sets the conversation without writing the session file", () => {
      restoreConversation({
        messages: [{ role: "user", content: "hi" }],
        summaries: [{ compacted: "summary", compactedAt: 0, tokens: 1 }],
        transcript: [{ message: "hi", role: "user", timestamp: 1 }],
      });

      assert.deepStrictEqual(getState().conversation, {
        messages: [{ role: "user", content: "hi" }],
        summaries: [{ compacted: "summary", compactedAt: 0, tokens: 1 }],
        transcript: [{ message: "hi", role: "user", timestamp: 1 }],
        toolEditDiffs: [],
      });
      assert.strictEqual(testFs._files.has(sessionFilePath), false);
    });
  });

  describe("persistence", () => {
    it("does not write when the session directory cannot be checked", async () => {
      mock.method(fsDeps, "existsSync", () => {
        throw makeErrnoError("EACCES");
      });
      const writes = mockStdoutWrites();

      const ok = await appendConversation({
        messages: [{ role: "assistant", content: "reply" }],
        transcript: [],
      });

      assert.strictEqual(ok, false);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to check if /fake-home/.local/state/lasso/sessions exists. Error: EACCES${RESET}\n`,
      ]);
      assert.strictEqual(testFs._files.has(sessionFilePath), false);
      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "assistant", content: "reply" },
      ]);
    });

    it("does not write when creating the session directory fails", async () => {
      mock.method(fsDeps, "mkdir", () =>
        Promise.reject(new Error("Permission denied")),
      );
      const writes = mockStdoutWrites();

      const ok = await appendConversation({
        messages: [{ role: "assistant", content: "reply" }],
        transcript: [],
      });

      assert.strictEqual(ok, false);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to create the directory: /fake-home/.local/state/lasso/sessions${RESET}\n`,
      ]);
      assert.strictEqual(testFs._files.has(sessionFilePath), false);
      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "assistant", content: "reply" },
      ]);
    });

    it("creates the session directory when it does not exist", async () => {
      await appendConversation({ messages: [], transcript: [] });

      assert.equal(testFs._dirs.has(sessionDir), true);
    });

    it("does not write when the session file cannot be written", async () => {
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("Permission denied")),
      );
      const writes = mockStdoutWrites();

      const ok = await resetConversation();

      assert.strictEqual(ok, false);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write the session file to /fake-home/.local/state/lasso/sessions/session-1234567890000.json${RESET}\n`,
      ]);
      assert.strictEqual(testFs._files.has(sessionFilePath), false);
    });

    it("does not write when the session file cannot be stringified", async () => {
      const circularContent: { self?: unknown } = {};
      circularContent.self = circularContent;
      const writes = mockStdoutWrites();

      const ok = await appendConversation({
        messages: [{ role: "user", content: circularContent }],
        transcript: [],
      });

      assert.strictEqual(ok, false);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to stringify the session file${RESET}\n`,
      ]);
      assert.strictEqual(testFs._files.has(sessionFilePath), false);
      assert.deepStrictEqual(getState().conversation.messages, [
        { role: "user", content: circularContent },
      ]);
    });
  });
});
