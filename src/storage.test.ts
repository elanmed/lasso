import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  deleteExpiredMail,
  deleteExpiredUsage,
  deleteSessionRecord,
  insertMail,
  insertSession,
  insertUsageEntry,
  listNewMail,
  listSessionMail,
  listSessionRecords,
  listUsageEntries,
  removeMailRecipient,
  setLastReadMailId,
  updateSessionHeartbeat,
} from "./storage.ts";
import {
  mockFailingDatabase,
  mockStdoutWrites,
  setupFakeDatabase,
  setupTestContext,
  RED,
  RESET,
} from "./test-helpers.ts";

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
  });
});
