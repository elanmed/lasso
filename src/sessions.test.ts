import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  endSession,
  listSessions,
  registerSession,
  startSessionHeartbeat,
} from "./sessions.ts";
import { actions, getState } from "./state.ts";
import { listProcesses } from "./supervisor.ts";
import { insertSessionHistoryMessages } from "./storage.ts";
import {
  addSessionRow,
  BLUE,
  mockBackgroundSpawn,
  mockClearInterval,
  mockFailingDatabase,
  mockProcessKill,
  mockSetInterval,
  mockStdoutWrites,
  setupTestContext,
  startBackgroundProcess,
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
          isSelf: true,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
        },
      ]);
    });

    it("records the task and access scope the session was launched with", () => {
      mock.method(Date, "now", () => 1_000);
      testProcessEnv._set("LASSO_TASK", "port the parser");
      actions.terminal.setIsReadOnly(true);

      registerSession("test-uuid");

      assert.deepStrictEqual(listSessions(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          parentSessionId: null,
          lastAliveAt: 1_000,
          isAlive: true,
          isSelf: true,
          prompt: "port the parser",
          isReadOnly: true,
          unreadMailCount: 0,
        },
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
          isSelf: true,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
        },
      ]);
    });

    it("marks the caller's own row and no other", () => {
      mock.method(Date, "now", () => 1_000);
      registerSession("test-uuid");
      addSessionRow({
        sessionId: "other-uuid",
        cwd: "/other-cwd",
        startedAt: 1_000,
        lastAliveAt: 999,
        parentSessionId: null,
      });

      assert.deepStrictEqual(listSessions(), [
        {
          sessionId: "test-uuid",
          cwd: "/test-cwd",
          parentSessionId: null,
          lastAliveAt: 1_000,
          isAlive: true,
          isSelf: true,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
        },
        {
          sessionId: "other-uuid",
          cwd: "/other-cwd",
          parentSessionId: null,
          lastAliveAt: 999,
          isAlive: true,
          isSelf: false,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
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
          isSelf: true,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
        },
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
          isSelf: true,
          prompt: null,
          isReadOnly: false,
          unreadMailCount: 0,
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

  describe("endSession", () => {
    it("removes the session from the registry", () => {
      registerSession("test-uuid");

      endSession({ isTyped: false, isExiting: true });

      assert.deepStrictEqual(listSessions(), []);
    });

    it("stops the heartbeat", () => {
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);
      registerSession("test-uuid");
      startSessionHeartbeat("test-uuid");

      endSession({ isTyped: false, isExiting: true });

      assert.deepStrictEqual(callbacks, []);
      assert.strictEqual(getState().session.heartbeatTimeout, null);
    });

    it("kills the session's background processes", () => {
      mockBackgroundSpawn({ pid: 4_242 });
      const signals = mockProcessKill();
      registerSession("test-uuid");
      startBackgroundProcess("sleep 10");

      endSession({ isTyped: false, isExiting: true });

      assert.deepStrictEqual(listProcesses(), []);
      assert.deepStrictEqual(signals, [
        { pid: -4_242, signal: 15 },
        { pid: -4_242, signal: 9 },
      ]);
    });

    it("prints the fork hint when the session has history", () => {
      mock.restoreAll();
      setupTestContext({ now: 42_000 });
      const getWrites = mockStdoutWrites();
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 42_000,
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      endSession({ isTyped: false, isExiting: true });

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Fork this session with /fork test-uuid${RESET}\n`,
        "\n",
      ]);
    });

    it("prints no fork hint when the session continues", () => {
      mock.restoreAll();
      setupTestContext({ now: 42_000 });
      const getWrites = mockStdoutWrites();
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 42_000,
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      endSession({ isTyped: true, isExiting: false });

      assert.deepStrictEqual(getWrites(), []);
    });

    it("prints nothing when the session never wrote history", () => {
      const getWrites = mockStdoutWrites();

      endSession({ isTyped: false, isExiting: true });

      assert.deepStrictEqual(getWrites(), []);
    });

    it("does nothing the second time it is called", () => {
      mock.restoreAll();
      setupTestContext({ now: 42_000 });
      const getWrites = mockStdoutWrites();
      insertSessionHistoryMessages({
        sessionId: "test-uuid",
        startedAt: 42_000,
        messages: [{ role: "user", content: "hello" }],
        transcript: [],
      });

      endSession({ isTyped: false, isExiting: true });
      endSession({ isTyped: false, isExiting: true });

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Fork this session with /fork test-uuid${RESET}\n`,
        "\n",
      ]);
    });
  });
});
