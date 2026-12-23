import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  deleteExpiredMail,
  deleteExpiredSessionHistory,
  deleteExpiredUsage,
  deleteSessionRecord,
  insertMail,
  insertSession,
  hasSessionHistory,
  sessionIdExists,
  insertSessionHistoryMessages,
  insertUsageEntry,
  listNewMail,
  listSavedSessions,
  listSessionHistoriesWithPreviews,
  listSessionMail,
  listSessionRecords,
  listUsageEntries,
  loadSessionHistory,
  removeMailRecipient,
  replaceSessionHistory,
  replaceSessionMessagesAndSummaries,
  setLastReadMailId,
  updateSessionHeartbeat,
} from "./storage.ts";
import {
  addSessionRow,
  mockFailingDatabase,
  mockStdoutWrites,
  setupFakeDatabase,
  setupTestContext,
  RED,
  RESET,
} from "./test-helpers.ts";
import { interruptContent } from "./schemas.ts";

function countTableRows(database: DatabaseSync, table: string) {
  const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
  return Number(row?.["count"]);
}

function addRegistryRow(sessionId: string) {
  addSessionRow({
    sessionId,
    cwd: "/test-cwd",
    startedAt: 1_000,
    lastAliveAt: 1_000,
    parentSessionId: null,
  });
}

describe("storage", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe("mail", () => {
    it("returns the mail it recorded along with its recipients", () => {
      addRegistryRow("test-uuid");
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid", "other-session"],
        body: "hello",
        createdAt: 1_000,
      });

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "sender-session",
          recipients: ["test-uuid", "other-session"],
          body: "hello",
          createdAt: 1_000,
        },
      ]);
    });

    it("returns a fanned out message once", () => {
      addRegistryRow("test-uuid");
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid", "other-session"],
        body: "both",
        createdAt: 1_000,
      });

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "sender-session",
          recipients: ["test-uuid", "other-session"],
          body: "both",
          createdAt: 1_000,
        },
      ]);
    });

    it("skips mail addressed to other sessions only", () => {
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["other-session"],
        body: "not for me",
        createdAt: 1_000,
      });

      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });

    it("skips mail at or before the session's cursor", () => {
      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 0,
        lastAliveAt: 0,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "first",
        createdAt: 1_000,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "second",
        createdAt: 1_000,
      });

      setLastReadMailId("test-uuid", 1);

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 2,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "second",
          createdAt: 1_000,
        },
      ]);
    });

    it("marks mail up to the session's cursor as delivered", () => {
      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 0,
        lastAliveAt: 0,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "first",
        createdAt: 1_000,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "second",
        createdAt: 1_000,
      });

      setLastReadMailId("test-uuid", 1);

      assert.deepStrictEqual(listSessionMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "first",
          createdAt: 1_000,
          delivered: true,
        },
        {
          id: 2,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "second",
          createdAt: 1_000,
          delivered: false,
        },
      ]);
    });

    it("keeps a fanned out message readable by the remaining recipients", () => {
      addRegistryRow("test-uuid");
      addRegistryRow("other-session");
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid", "other-session"],
        body: "both",
        createdAt: 1_000,
      });

      removeMailRecipient("test-uuid");

      assert.deepStrictEqual(listNewMail("other-session"), [
        {
          id: 1,
          senderSessionId: "sender-session",
          recipients: ["other-session"],
          body: "both",
          createdAt: 1_000,
        },
      ]);
      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });

    it("deletes mail addressed only to the departing session", () => {
      addRegistryRow("test-uuid");
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "only me",
        createdAt: 1_000,
      });

      removeMailRecipient("test-uuid");

      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });

    it("deletes mail older than the given time", () => {
      addRegistryRow("test-uuid");
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "expired",
        createdAt: 1_000,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "recent",
        createdAt: 2_000,
      });

      deleteExpiredMail(1_500);

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 2,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "recent",
          createdAt: 2_000,
        },
      ]);
    });

    it("returns no mail once the session's registry row is gone", () => {
      addRegistryRow("test-uuid");
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "hello",
        createdAt: 1_000,
      });

      deleteSessionRecord("test-uuid");

      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });
  });

  describe("sessions", () => {
    it("returns the session it recorded", () => {
      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 2_000,
        pid: 4_242,
        parentSessionId: "parent-session",
        forkedFromSessionId: null,
        prompt: "port the parser",
        isReadOnly: true,
      });

      assert.deepStrictEqual(listSessionRecords(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          startedAt: 1_000,
          lastAliveAt: 2_000,
          pid: 4_242,
          parentSessionId: "parent-session",
          forkedFromSessionId: null,
          prompt: "port the parser",
          isReadOnly: true,
          unreadMailCount: 0,
        },
      ]);
    });

    it("orders sessions by the most recent heartbeat", () => {
      insertSession({
        sessionId: "later-session",
        cwd: "/later",
        startedAt: 2_000,
        lastAliveAt: 2_000,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });
      insertSession({
        sessionId: "earlier-session",
        cwd: "/earlier",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });

      assert.deepStrictEqual(
        listSessionRecords()?.map((record) => record.sessionId),
        ["later-session", "earlier-session"],
      );
    });

    it("refreshes the last heartbeat", () => {
      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });

      updateSessionHeartbeat("test-uuid", 20_000);

      assert.deepStrictEqual(listSessionRecords(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          startedAt: 1_000,
          lastAliveAt: 20_000,
          pid: 4_242,
          parentSessionId: null,
          forkedFromSessionId: null,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
        },
      ]);
    });

    it("deletes the session", () => {
      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });

      deleteSessionRecord("test-uuid");

      assert.deepStrictEqual(listSessionRecords(), []);
    });

    it("counts undelivered mail addressed to the session", () => {
      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        pid: 4_242,
        parentSessionId: null,
        forkedFromSessionId: null,
        prompt: null,
        isReadOnly: false,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body: "hello",
        createdAt: 1_000,
      });
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["other-session"],
        body: "elsewhere",
        createdAt: 1_000,
      });

      assert.deepStrictEqual(
        listSessionRecords()?.map((record) => record.unreadMailCount),
        [1],
      );
    });
  });

  describe("usage", () => {
    it("returns the usage it recorded", () => {
      insertUsageEntry({
        model: "main-model",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        createdAt: 1_000,
      });

      assert.deepStrictEqual(listUsageEntries(), [
        {
          model: "main-model",
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
          createdAt: 1_000,
        },
      ]);
    });

    it("deletes usage older than the given time", () => {
      insertUsageEntry({
        model: "main-model",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        createdAt: 1_000,
      });
      insertUsageEntry({
        model: "main-model",
        inputTokens: 200,
        outputTokens: 60,
        cacheReadTokens: 20,
        cacheWriteTokens: 6,
        createdAt: 2_000,
      });

      deleteExpiredUsage(1_500);

      assert.deepStrictEqual(listUsageEntries(), [
        {
          model: "main-model",
          inputTokens: 200,
          outputTokens: 60,
          cacheReadTokens: 20,
          cacheWriteTokens: 6,
          createdAt: 2_000,
        },
      ]);
    });
  });

  describe("session history", () => {
    it("loads back a message whose content is a tool call array", () => {
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [
          { role: "user", content: "read the file" },
          {
            role: "assistant",
            content: [
              {
                type: "tool-call",
                toolCallId: "call-1",
                toolName: "read",
                input: { filePath: "/a.txt" },
              },
            ],
          },
        ],
        transcript: [],
      });

      assert.deepStrictEqual(loadSessionHistory("test-uuid"), {
        messages: [
          { role: "user", content: "read the file" },
          {
            role: "assistant",
            content: [
              {
                type: "tool-call",
                toolCallId: "call-1",
                toolName: "read",
                input: { filePath: "/a.txt" },
              },
            ],
          },
        ],
        summaries: [],
        transcript: [],
      });
    });

    it("replaces the messages and summaries and keeps the transcript", () => {
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [{ role: "user", content: "old" }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });

      replaceSessionMessagesAndSummaries({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "new summary", compactedAt: 2, tokens: 2 }],
      });

      assert.deepStrictEqual(loadSessionHistory("test-uuid"), {
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "new summary", compactedAt: 2, tokens: 2 }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });
    });

    it("replaces every list of a session in one write", () => {
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [{ role: "user", content: "old" }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });

      replaceSessionHistory({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [{ role: "user", content: "restored" }],
        summaries: [
          { compacted: "restored summary", compactedAt: 2, tokens: 3 },
        ],
        transcript: [{ message: "restored", role: "user", timestamp: 2 }],
      });

      assert.deepStrictEqual(loadSessionHistory("test-uuid"), {
        messages: [{ role: "user", content: "restored" }],
        summaries: [
          { compacted: "restored summary", compactedAt: 2, tokens: 3 },
        ],
        transcript: [{ message: "restored", role: "user", timestamp: 2 }],
      });
      assert.deepStrictEqual(listSavedSessions(), [
        { sessionId: "test-uuid", startedAt: 1_000 },
      ]);
    });

    it("keeps two sessions written alternately apart", () => {
      insertSessionHistoryMessages({
        sessionId: "first",
        startedAt: 1_000,
        messages: [{ role: "user", content: "one" }],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionId: "second",
        startedAt: 2_000,
        messages: [{ role: "user", content: "two" }],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionId: "first",
        startedAt: 1_000,
        messages: [{ role: "assistant", content: "three" }],
        transcript: [],
      });

      assert.deepStrictEqual(loadSessionHistory("first"), {
        messages: [
          { role: "user", content: "one" },
          { role: "assistant", content: "three" },
        ],
        summaries: [],
        transcript: [],
      });
      assert.deepStrictEqual(loadSessionHistory("second"), {
        messages: [{ role: "user", content: "two" }],
        summaries: [],
        transcript: [],
      });
    });

    it("returns null when the session has no parent row", () => {
      assert.strictEqual(loadSessionHistory("missing-session"), null);
    });

    it("deletes the parent row and every child row when a session expires", () => {
      const database = setupFakeDatabase();
      replaceSessionHistory({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [{ role: "user", content: "hi" }],
        summaries: [{ compacted: "summary", compactedAt: 1, tokens: 1 }],
        transcript: [{ message: "hi", role: "user", timestamp: 1 }],
      });

      assert.strictEqual(deleteExpiredSessionHistory(2_000), 1);

      assert.strictEqual(loadSessionHistory("test-uuid"), null);
      assert.strictEqual(countTableRows(database, "session_history"), 0);
      assert.strictEqual(countTableRows(database, "session_messages"), 0);
      assert.strictEqual(countTableRows(database, "session_summaries"), 0);
      assert.strictEqual(countTableRows(database, "session_transcript"), 0);
    });

    it("deletes only the histories older than the cutoff", () => {
      insertSessionHistoryMessages({
        sessionId: "old",
        startedAt: 1_000,
        messages: [],
        transcript: [{ message: "old", role: "user", timestamp: 1_000 }],
      });
      insertSessionHistoryMessages({
        sessionId: "new",
        startedAt: 2_000,
        messages: [],
        transcript: [{ message: "new", role: "user", timestamp: 2_000 }],
      });

      assert.strictEqual(deleteExpiredSessionHistory(1_500), 1);

      assert.deepStrictEqual(loadSessionHistory("old"), null);
      assert.deepStrictEqual(listSavedSessions(), [
        { sessionId: "new", startedAt: 2_000 },
      ]);
    });

    it("lists the saved sessions newest first", () => {
      insertSessionHistoryMessages({
        sessionId: "two",
        startedAt: 2_000,
        messages: [],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionId: "three",
        startedAt: 3_000,
        messages: [],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionId: "one",
        startedAt: 1_000,
        messages: [],
        transcript: [],
      });

      assert.deepStrictEqual(listSavedSessions(), [
        { sessionId: "three", startedAt: 3_000 },
        { sessionId: "two", startedAt: 2_000 },
        { sessionId: "one", startedAt: 1_000 },
      ]);
    });

    it("previews the last five transcript entries per session and skips the interrupt entry", () => {
      insertSessionHistoryMessages({
        sessionId: "one",
        startedAt: 1_000,
        messages: [],
        transcript: [
          { message: "one", role: "user", timestamp: 1 },
          { message: "two", role: "assistant", timestamp: 2 },
          { message: "three", role: "user", timestamp: 3 },
          { message: "four", role: "assistant", timestamp: 4 },
          { message: "five", role: "user", timestamp: 5 },
          { message: "six", role: "assistant", timestamp: 6 },
        ],
      });
      insertSessionHistoryMessages({
        sessionId: "two",
        startedAt: 2_000,
        messages: [],
        transcript: [
          { message: interruptContent, role: "assistant", timestamp: 1 },
          { message: "hello", role: "user", timestamp: 2 },
        ],
      });

      assert.deepStrictEqual(listSessionHistoriesWithPreviews(), [
        {
          sessionId: "two",
          startedAt: 2_000,
          previews: [{ role: "user", message: "hello" }],
        },
        {
          sessionId: "one",
          startedAt: 1_000,
          previews: [
            { role: "assistant", message: "two" },
            { role: "user", message: "three" },
            { role: "assistant", message: "four" },
            { role: "user", message: "five" },
            { role: "assistant", message: "six" },
          ],
        },
      ]);
    });

    it("pages a session that only holds an interrupt entry with no previews", () => {
      insertSessionHistoryMessages({
        sessionId: "one",
        startedAt: 1_000,
        messages: [],
        transcript: [
          { message: interruptContent, role: "assistant", timestamp: 1 },
        ],
      });

      assert.deepStrictEqual(listSessionHistoriesWithPreviews(), [
        { sessionId: "one", startedAt: 1_000, previews: [] },
      ]);
    });

    it("skips a stored transcript entry it cannot parse", () => {
      const database = setupFakeDatabase();
      insertSessionHistoryMessages({
        sessionId: "one",
        startedAt: 1_000,
        messages: [],
        transcript: [{ message: "kept", role: "user", timestamp: 1 }],
      });
      database
        .prepare(
          "INSERT INTO session_transcript (session_id, created_at, role, message) VALUES (?, ?, ?, ?)",
        )
        .run("one", 2, "system", "bad");
      const getWrites = mockStdoutWrites();

      assert.deepStrictEqual(loadSessionHistory("one"), {
        messages: [],
        summaries: [],
        transcript: [{ message: "kept", role: "user", timestamp: 1 }],
      });
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to parse a stored session transcript entry${RESET}\n`,
      ]);
    });

    it("skips a stored message it cannot parse", () => {
      const database = setupFakeDatabase();
      insertSessionHistoryMessages({
        sessionId: "one",
        startedAt: 1_000,
        messages: [{ role: "user", content: "kept" }],
        transcript: [],
      });
      database
        .prepare(
          "INSERT INTO session_messages (session_id, role, message) VALUES (?, ?, ?)",
        )
        .run("one", "user", "not json");
      const getWrites = mockStdoutWrites();

      assert.deepStrictEqual(loadSessionHistory("one"), {
        messages: [{ role: "user", content: "kept" }],
        summaries: [],
        transcript: [],
      });
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to parse a stored session message${RESET}\n`,
      ]);
    });
  });

  describe("database failures", () => {
    it("prints the error once and returns null when it cannot read", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(listNewMail("test-uuid"), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to read the mail. Error: database is locked${RESET}\n`,
      ]);
    });

    it("prints the error once and returns false when it cannot write", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(setLastReadMailId("test-uuid", 1), false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to advance the mail cursor. Error: database is locked${RESET}\n`,
      ]);
    });

    it("prints the error once and returns null when it cannot load a session history", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(loadSessionHistory("test-uuid"), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to load the session history. Error: database is locked${RESET}\n`,
      ]);
    });

    it("prints the error once and returns false when it cannot save a session history", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(
        insertSessionHistoryMessages({
          sessionId: "test-uuid",
          startedAt: 1_000,
          messages: [],
          transcript: [],
        }),
        false,
      );
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to save the session history. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("sessionIdExists", () => {
    it("is true for a registered session", () => {
      addSessionRow({
        sessionId: "amber-tiger-lantern",
        cwd: "/repo",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        parentSessionId: null,
      });

      assert.strictEqual(sessionIdExists("amber-tiger-lantern"), true);
    });

    it("is true for an id only a finished session ever held", () => {
      insertSessionHistoryMessages({
        sessionId: "amber-tiger-lantern",
        startedAt: 1_000,
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      assert.strictEqual(sessionIdExists("amber-tiger-lantern"), true);
    });

    it("is false for an id the store never held", () => {
      assert.strictEqual(sessionIdExists("amber-tiger-lantern"), false);
    });

    it("returns null when the database fails", () => {
      const getWrites = mockStdoutWrites();
      mockFailingDatabase();

      assert.strictEqual(sessionIdExists("amber-tiger-lantern"), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}\u203c Failed to check the session id. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("hasSessionHistory", () => {
    it("is false when the session never wrote its history", () => {
      assert.strictEqual(hasSessionHistory("test-uuid"), false);
    });

    it("is true once the session's history is written", () => {
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      assert.strictEqual(hasSessionHistory("test-uuid"), true);
    });

    it("is false for a session that holds no history", () => {
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 1_000,
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      assert.strictEqual(hasSessionHistory("missing-session"), false);
    });

    it("returns null and prints the error when the database fails", () => {
      const getWrites = mockStdoutWrites();
      mockFailingDatabase();

      assert.strictEqual(hasSessionHistory("test-uuid"), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}\u203c Failed to check the session history. Error: database is locked${RESET}\n`,
      ]);
    });
  });
});
