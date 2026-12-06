import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  deleteExpiredMail,
  deleteExpiredSessionHistory,
  deleteExpiredUsage,
  deleteSessionHistory,
  deleteSessionRecord,
  insertMail,
  insertSession,
  hasSessionHistory,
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
  countTableRows,
  mockFailingDatabase,
  mockStdoutWrites,
  setupFakeDatabase,
  setupTestContext,
  RED,
  RESET,
} from "./test-helpers.ts";
import { interruptContent } from "./schemas.ts";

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
          prompt: "port the parser",
          isReadOnly: true,
          unreadMailCount: 0,
        },
      ]);
    });

    it("orders sessions by when they started", () => {
      insertSession({
        sessionId: "later-session",
        cwd: "/later",
        startedAt: 2_000,
        lastAliveAt: 2_000,
        pid: 4_242,
        parentSessionId: null,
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
        prompt: null,
        isReadOnly: false,
      });

      assert.deepStrictEqual(
        listSessionRecords()?.map((record) => record.sessionId),
        ["earlier-session", "later-session"],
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

    it("migrates a sessions table that predates the task and access scope", () => {
      const database = setupFakeDatabase();
      database.exec(`CREATE TABLE sessions (
        session_id TEXT PRIMARY KEY,
        cwd TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        last_alive_at INTEGER NOT NULL,
        last_read_id INTEGER NOT NULL DEFAULT 0,
        pid INTEGER,
        parent_session_id TEXT
      )`);

      insertSession({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        pid: 4_242,
        parentSessionId: null,
        prompt: "port the parser",
        isReadOnly: true,
      });

      assert.deepStrictEqual(listSessionRecords(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          startedAt: 1_000,
          lastAliveAt: 1_000,
          pid: 4_242,
          parentSessionId: null,
          prompt: "port the parser",
          isReadOnly: true,
          unreadMailCount: 0,
        },
      ]);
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
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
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

      assert.deepStrictEqual(loadSessionHistory(1_000), {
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
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
        messages: [{ role: "user", content: "old" }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });

      replaceSessionMessagesAndSummaries({
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
        messages: [
          { role: "assistant", content: "summary" },
          { role: "user", content: "new" },
        ],
        summaries: [{ compacted: "new summary", compactedAt: 2, tokens: 2 }],
      });

      assert.deepStrictEqual(loadSessionHistory(1_000), {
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
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
        messages: [{ role: "user", content: "old" }],
        transcript: [{ message: "old input", role: "user", timestamp: 1 }],
      });

      replaceSessionHistory({
        sessionStartDate: 1_000,
        sessionId: "resumed-session",
        messages: [{ role: "user", content: "restored" }],
        summaries: [
          { compacted: "restored summary", compactedAt: 2, tokens: 3 },
        ],
        transcript: [{ message: "restored", role: "user", timestamp: 2 }],
      });

      assert.deepStrictEqual(loadSessionHistory(1_000), {
        messages: [{ role: "user", content: "restored" }],
        summaries: [
          { compacted: "restored summary", compactedAt: 2, tokens: 3 },
        ],
        transcript: [{ message: "restored", role: "user", timestamp: 2 }],
      });
      assert.deepStrictEqual(listSavedSessions(), [
        { sessionStartDate: 1_000, sessionId: "test-uuid" },
      ]);
    });

    it("keeps two sessions written alternately apart", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "first",
        messages: [{ role: "user", content: "one" }],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionStartDate: 2_000,
        sessionId: "second",
        messages: [{ role: "user", content: "two" }],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "first",
        messages: [{ role: "assistant", content: "three" }],
        transcript: [],
      });

      assert.deepStrictEqual(loadSessionHistory(1_000), {
        messages: [
          { role: "user", content: "one" },
          { role: "assistant", content: "three" },
        ],
        summaries: [],
        transcript: [],
      });
      assert.deepStrictEqual(loadSessionHistory(2_000), {
        messages: [{ role: "user", content: "two" }],
        summaries: [],
        transcript: [],
      });
    });

    it("returns null when the session has no parent row", () => {
      assert.strictEqual(loadSessionHistory(1_000), null);
    });

    it("deletes the parent row and every child row", () => {
      const database = setupFakeDatabase();
      replaceSessionHistory({
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
        messages: [{ role: "user", content: "hi" }],
        summaries: [{ compacted: "summary", compactedAt: 1, tokens: 1 }],
        transcript: [{ message: "hi", role: "user", timestamp: 1 }],
      });

      deleteSessionHistory(1_000);

      assert.strictEqual(loadSessionHistory(1_000), null);
      assert.strictEqual(countTableRows(database, "session_history"), 0);
      assert.strictEqual(countTableRows(database, "session_messages"), 0);
      assert.strictEqual(countTableRows(database, "session_summaries"), 0);
      assert.strictEqual(countTableRows(database, "session_transcript"), 0);
    });

    it("deletes only the histories older than the cutoff", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "old",
        messages: [],
        transcript: [{ message: "old", role: "user", timestamp: 1_000 }],
      });
      insertSessionHistoryMessages({
        sessionStartDate: 2_000,
        sessionId: "new",
        messages: [],
        transcript: [{ message: "new", role: "user", timestamp: 2_000 }],
      });

      assert.strictEqual(deleteExpiredSessionHistory(1_500), 1);

      assert.deepStrictEqual(loadSessionHistory(1_000), null);
      assert.deepStrictEqual(listSavedSessions(), [
        { sessionStartDate: 2_000, sessionId: "new" },
      ]);
    });

    it("lists the saved sessions newest first", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 2_000,
        sessionId: "two",
        messages: [],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionStartDate: 3_000,
        sessionId: "three",
        messages: [],
        transcript: [],
      });
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "one",
        messages: [],
        transcript: [],
      });

      assert.deepStrictEqual(listSavedSessions(), [
        { sessionStartDate: 3_000, sessionId: "three" },
        { sessionStartDate: 2_000, sessionId: "two" },
        { sessionStartDate: 1_000, sessionId: "one" },
      ]);
    });

    it("pages five transcript entries per session and skips the interrupt entry", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "one",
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
        sessionStartDate: 2_000,
        sessionId: "two",
        messages: [],
        transcript: [
          { message: interruptContent, role: "assistant", timestamp: 1 },
          { message: "hello", role: "user", timestamp: 2 },
        ],
      });

      assert.deepStrictEqual(listSessionHistoriesWithPreviews(), [
        {
          sessionStartDate: 2_000,
          sessionId: "two",
          previews: [{ role: "user", message: "hello" }],
        },
        {
          sessionStartDate: 1_000,
          sessionId: "one",
          previews: [
            { role: "user", message: "one" },
            { role: "assistant", message: "two" },
            { role: "user", message: "three" },
            { role: "assistant", message: "four" },
            { role: "user", message: "five" },
          ],
        },
      ]);
    });

    it("pages a session that only holds an interrupt entry with no previews", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "one",
        messages: [],
        transcript: [
          { message: interruptContent, role: "assistant", timestamp: 1 },
        ],
      });

      assert.deepStrictEqual(listSessionHistoriesWithPreviews(), [
        { sessionStartDate: 1_000, sessionId: "one", previews: [] },
      ]);
    });

    it("skips a stored transcript entry it cannot parse", () => {
      const database = setupFakeDatabase();
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "one",
        messages: [],
        transcript: [{ message: "kept", role: "user", timestamp: 1 }],
      });
      database
        .prepare(
          "INSERT INTO session_transcript (session_start_date, created_at, role, message) VALUES (?, ?, ?, ?)",
        )
        .run(1_000, 2, "system", "bad");
      const getWrites = mockStdoutWrites();

      assert.deepStrictEqual(loadSessionHistory(1_000), {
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
        sessionStartDate: 1_000,
        sessionId: "one",
        messages: [{ role: "user", content: "kept" }],
        transcript: [],
      });
      database
        .prepare(
          "INSERT INTO session_messages (session_start_date, role, message) VALUES (?, ?, ?)",
        )
        .run(1_000, "user", "not json");
      const getWrites = mockStdoutWrites();

      assert.deepStrictEqual(loadSessionHistory(1_000), {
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

      assert.strictEqual(loadSessionHistory(1_000), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to load the session history. Error: database is locked${RESET}\n`,
      ]);
    });

    it("prints the error once and returns false when it cannot save a session history", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(
        insertSessionHistoryMessages({
          sessionStartDate: 1_000,
          sessionId: "test-uuid",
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

  describe("hasSessionHistory", () => {
    it("is false when the session never wrote its history", () => {
      assert.strictEqual(hasSessionHistory(1_000), false);
    });

    it("is true once the session's history is written", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      assert.strictEqual(hasSessionHistory(1_000), true);
    });

    it("is false for a start date that holds no history", () => {
      insertSessionHistoryMessages({
        sessionStartDate: 1_000,
        sessionId: "test-uuid",
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      assert.strictEqual(hasSessionHistory(2_000), false);
    });

    it("returns null and prints the error when the database fails", () => {
      const getWrites = mockStdoutWrites();
      mockFailingDatabase();

      assert.strictEqual(hasSessionHistory(1_000), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}\u203c Failed to check the session history. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("session mail cursor", () => {
    const addMail = (body: string, createdAt: number) => {
      insertMail({
        senderSessionId: "sender-session",
        recipients: ["test-uuid"],
        body,
        createdAt,
      });
    };

    const addTestSession = () => {
      addSessionRow({
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        startedAt: 1_000,
        lastAliveAt: 1_000,
        parentSessionId: null,
      });
    };

    const readAll = () => {
      const mail = listNewMail("test-uuid");
      const last = mail?.at(-1);
      if (last !== undefined) setLastReadMailId("test-uuid", last.id);
    };

    it("delivers only the letters sent after the cursor when the session begins again", () => {
      addTestSession();
      addMail("first", 2_000);
      readAll();
      addMail("second", 3_000);
      deleteSessionRecord("test-uuid");

      addTestSession();

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 2,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "second",
          createdAt: 3_000,
        },
      ]);
    });

    it("keeps the newest cursor when it advances more than once", () => {
      addTestSession();
      addMail("first", 2_000);
      readAll();
      addMail("second", 3_000);
      readAll();
      addMail("third", 4_000);
      deleteSessionRecord("test-uuid");

      addTestSession();

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 3,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "third",
          createdAt: 4_000,
        },
      ]);
    });

    it("delivers a letter sent while the session was ended", () => {
      addTestSession();
      addMail("first", 2_000);
      readAll();
      deleteSessionRecord("test-uuid");
      addMail("during the gap", 3_000);

      addTestSession();

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 2,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "during the gap",
          createdAt: 3_000,
        },
      ]);
    });

    it("delivers every letter to a session that never read mail", () => {
      addTestSession();
      deleteSessionRecord("test-uuid");
      addTestSession();
      addMail("hello", 2_000);

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "hello",
          createdAt: 2_000,
        },
      ]);
    });

    it("delivers a letter newer than a cursor whose letters expired", () => {
      addTestSession();
      addMail("first", 2_000);
      readAll();
      deleteSessionRecord("test-uuid");
      deleteExpiredMail(2_500);
      addMail("second", 4_000);

      addTestSession();

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 2,
          senderSessionId: "sender-session",
          recipients: ["test-uuid"],
          body: "second",
          createdAt: 4_000,
        },
      ]);
    });

    it("keeps the cursor across ending and beginning more than once", () => {
      addTestSession();
      addMail("first", 2_000);
      readAll();
      deleteSessionRecord("test-uuid");
      addTestSession();
      deleteSessionRecord("test-uuid");
      addTestSession();

      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });
  });
});
