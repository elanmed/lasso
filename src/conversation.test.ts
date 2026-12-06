import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  appendConversation,
  beginConversation,
  compactConversation,
  getUnsummarizedMessages,
  projectSummaries,
  resetConversation,
  restoreConversation,
} from "./conversation.ts";
import { actions, getState } from "./state.ts";
import {
  mockFailingDatabase,
  mockStdoutWrites,
  setupTestContext,
  RED,
  RESET,
} from "./test-helpers.ts";
import { insertSessionHistoryMessages, loadSessionHistory } from "./storage.ts";

describe("conversation", () => {
  beforeEach(() => {
    mock.restoreAll();
    setupTestContext({ now: 1_234_567_890_000 });
  });

  afterEach(() => {
    mock.restoreAll();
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
    it("appends messages and transcript entries as rows", () => {
      const ok = appendConversation({
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "reply" },
        ],
        transcript: [{ message: "reply", role: "assistant", timestamp: 7 }],
      });

      assert.strictEqual(ok, true);
      assert.deepStrictEqual(getState().conversation, {
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "reply" },
        ],
        summaries: [],
        transcript: [{ message: "reply", role: "assistant", timestamp: 7 }],
        toolEditDiffs: [],
        hasPersistedHistory: true,
      });
      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "reply" },
        ],
        summaries: [],
        transcript: [{ message: "reply", role: "assistant", timestamp: 7 }],
      });
    });

    it("appends only the new rows on a later step", () => {
      appendConversation({
        messages: [{ role: "user", content: "one" }],
        transcript: [{ message: "one", role: "user", timestamp: 1 }],
      });

      appendConversation({
        messages: [{ role: "assistant", content: "two" }],
        transcript: [{ message: "two", role: "assistant", timestamp: 2 }],
      });

      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [
          { role: "user", content: "one" },
          { role: "assistant", content: "two" },
        ],
        summaries: [],
        transcript: [
          { message: "one", role: "user", timestamp: 1 },
          { message: "two", role: "assistant", timestamp: 2 },
        ],
      });
    });

    it("replaces this session's rows when the first append follows a resume", () => {
      appendConversation({
        messages: [{ role: "user", content: "abandoned" }],
        transcript: [{ message: "abandoned", role: "user", timestamp: 1 }],
      });

      restoreConversation({
        messages: [{ role: "user", content: "restored" }],
        summaries: [],
        transcript: [{ message: "restored", role: "user", timestamp: 2 }],
      });
      appendConversation({
        messages: [{ role: "assistant", content: "reply" }],
        transcript: [{ message: "reply", role: "assistant", timestamp: 3 }],
      });

      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [
          { role: "user", content: "restored" },
          { role: "assistant", content: "reply" },
        ],
        summaries: [],
        transcript: [
          { message: "restored", role: "user", timestamp: 2 },
          { message: "reply", role: "assistant", timestamp: 3 },
        ],
      });
    });

    it("writes the restored rows with the first append after a resume", () => {
      restoreConversation({
        messages: [{ role: "user", content: "restored" }],
        summaries: [
          { compacted: "restored summary", compactedAt: 1, tokens: 2 },
        ],
        transcript: [{ message: "restored", role: "user", timestamp: 1 }],
      });

      appendConversation({
        messages: [{ role: "assistant", content: "reply" }],
        transcript: [{ message: "reply", role: "assistant", timestamp: 2 }],
      });

      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [
          { role: "user", content: "restored" },
          { role: "assistant", content: "reply" },
        ],
        summaries: [
          { compacted: "restored summary", compactedAt: 1, tokens: 2 },
        ],
        transcript: [
          { message: "restored", role: "user", timestamp: 1 },
          { message: "reply", role: "assistant", timestamp: 2 },
        ],
      });
    });
  });

  describe("compactConversation", () => {
    it("replaces the messages and summaries and keeps the transcript", () => {
      appendConversation({
        messages: [{ role: "user", content: "old" }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });

      const ok = compactConversation({
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "summary", compactedAt: 5, tokens: 2 }],
      });

      assert.strictEqual(ok, true);
      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "summary", compactedAt: 5, tokens: 2 }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });
      assert.strictEqual(getState().conversation.hasPersistedHistory, true);
    });

    it("creates the session rows when nothing was appended yet", () => {
      const ok = compactConversation({
        messages: [{ role: "user", content: "new" }],
        summaries: [{ compacted: "summary", compactedAt: 5, tokens: 2 }],
      });

      assert.strictEqual(ok, true);
      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [{ role: "user", content: "new" }],
        summaries: [{ compacted: "summary", compactedAt: 5, tokens: 2 }],
        transcript: [],
      });
    });
  });

  describe("resetConversation", () => {
    it("deletes this session's rows and leaves another session's rows", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "other-session",
        messages: [{ role: "user", content: "other" }],
        transcript: [],
      });
      appendConversation({
        messages: [{ role: "user", content: "mine" }],
        transcript: [{ message: "mine", role: "user", timestamp: 1 }],
      });

      const ok = resetConversation();

      assert.strictEqual(ok, true);
      assert.strictEqual(loadSessionHistory(1_234_567_890_000), null);
      assert.deepStrictEqual(loadSessionHistory(1_000), {
        messages: [{ role: "user", content: "other" }],
        summaries: [],
        transcript: [],
      });
      assert.deepStrictEqual(getState().conversation, {
        messages: [],
        summaries: [],
        transcript: [],
        toolEditDiffs: [],
        hasPersistedHistory: false,
      });
    });
  });

  describe("beginConversation", () => {
    it("empties the conversation and leaves the stored history alone", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 0,
        sessionId: "test-uuid",
        messages: [{ role: "user", content: "hello" }],
        transcript: [{ message: "hello", role: "user", timestamp: 1 }],
      });
      actions.conversation.setMessages([{ role: "user", content: "hello" }]);
      actions.conversation.setTranscript([
        { message: "hello", role: "user", timestamp: 1 },
      ]);
      actions.conversation.setHasPersistedHistory(true);

      beginConversation();

      assert.deepStrictEqual(getState().conversation, {
        messages: [],
        summaries: [],
        transcript: [],
        toolEditDiffs: [],
        hasPersistedHistory: false,
      });
      assert.deepStrictEqual(loadSessionHistory(0), {
        messages: [{ role: "user", content: "hello" }],
        summaries: [],
        transcript: [{ message: "hello", role: "user", timestamp: 1 }],
      });
    });
  });

  describe("restoreConversation", () => {
    it("sets the conversation without writing rows", () => {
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
        hasPersistedHistory: false,
      });
      assert.strictEqual(loadSessionHistory(1_234_567_890_000), null);
    });
  });

  describe("database failures", () => {
    it("rolls the compacted history back when it cannot be written", () => {
      appendConversation({
        messages: [{ role: "user", content: "old" }],
        transcript: [{ message: "old", role: "user", timestamp: 1 }],
      });
      mockStdoutWrites();
      const circularContent: { self?: unknown } = {};
      circularContent.self = circularContent;

      const ok = compactConversation({
        messages: [{ role: "user", content: circularContent }],
        summaries: [{ compacted: "summary", compactedAt: 2, tokens: 3 }],
      });

      assert.strictEqual(ok, false);
      assert.deepStrictEqual(loadSessionHistory(1_234_567_890_000), {
        messages: [{ role: "user", content: "old" }],
        summaries: [],
        transcript: [{ message: "old", role: "user", timestamp: 1 }],
      });
    });

    it("prints the error and leaves the rows unwritten", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      const ok = appendConversation({
        messages: [{ role: "assistant", content: "reply" }],
        transcript: [],
      });

      assert.strictEqual(ok, false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to save the session history. Error: database is locked${RESET}\n`,
      ]);
      assert.strictEqual(getState().conversation.hasPersistedHistory, false);
    });
  });
});
