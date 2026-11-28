import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  deleteSession,
  listSessions,
  registerSession,
  startSessionHeartbeat,
} from "./sessions.ts";
import {
  mockFailingDatabase,
  mockSetInterval,
  mockStdoutWrites,
  setupTestContext,
  testProcessEnv,
  RED,
  RESET,
} from "./test-helpers.ts";

describe("sessions", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe("registerSession", () => {
    it("adds the running session to the registry", () => {
      mock.method(Date, "now", () => 1_000);

      registerSession("test-uuid");

      assert.deepStrictEqual(listSessions(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          parentSessionId: null,
          lastAliveAt: 1_000,
          isAlive: true,
        },
      ]);
    });

    it("prints the error and does not throw when the database fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      registerSession("test-uuid");

      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to register the session. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("listSessions", () => {
    it("lists a registered session with its working directory, parent, and liveness", () => {
      mock.method(Date, "now", () => 1_000);
      testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

      registerSession("test-uuid");

      assert.deepStrictEqual(listSessions(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          parentSessionId: "parent-session",
          lastAliveAt: 1_000,
          isAlive: true,
        },
      ]);
    });

    it("reports a session as not alive once its last heartbeat is over 60 seconds old", () => {
      mock.method(Date, "now", () => 1_000);
      registerSession("test-uuid");

      mock.method(Date, "now", () => 61_001);

      assert.deepStrictEqual(listSessions(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          parentSessionId: null,
          lastAliveAt: 1_000,
          isAlive: false,
        },
      ]);
    });

    it("prints the error and returns null when the database fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(listSessions(), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to list sessions. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("startSessionHeartbeat", () => {
    it("refreshes the last heartbeat on each tick", () => {
      mock.method(Date, "now", () => 1_000);
      registerSession("test-uuid");
      const callbacks = mockSetInterval();
      const stopHeartbeat = startSessionHeartbeat("test-uuid");

      mock.method(Date, "now", () => 20_000);
      callbacks[0]?.();

      assert.deepStrictEqual(listSessions(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          parentSessionId: null,
          lastAliveAt: 20_000,
          isAlive: true,
        },
      ]);
      stopHeartbeat();
    });

    it("prints the error once and stops when the database fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();
      const cleared: unknown[] = [];
      mock.method(globalThis, "clearInterval", (timer: unknown) => {
        cleared.push(timer);
      });
      const callbacks = mockSetInterval();
      const stopHeartbeat = startSessionHeartbeat("test-uuid");

      callbacks[0]?.();

      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to update the session heartbeat. Error: database is locked${RESET}\n`,
      ]);
      assert.deepStrictEqual(cleared, [1]);
      stopHeartbeat();
    });
  });

  describe("deleteSession", () => {
    it("removes the session row", () => {
      mock.method(Date, "now", () => 1_000);
      registerSession("test-uuid");

      deleteSession("test-uuid");

      assert.deepStrictEqual(listSessions(), []);
    });

    it("prints the error and does not throw when the database fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      deleteSession("test-uuid");

      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to delete the session. Error: database is locked${RESET}\n`,
      ]);
    });
  });
});
