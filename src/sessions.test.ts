import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { ModelMessage } from "ai";
import {
  endSession,
  forkSession,
  listSessions,
  registerSession,
  startNewSession,
  startSession,
} from "./sessions.ts";
import { actions, getState } from "./state.ts";
import type { TranscriptEntry } from "./schemas.ts";
import {
  addSessionRow,
  BLUE,
  getParentMailBodies,
  mockBackgroundSpawn,
  mockClearInterval,
  mockFailingDatabase,
  mockProcessKill,
  mockSetInterval,
  mockSessionId,
  mockSessionIds,
  setupTestContext,
  startBackgroundProcess,
  testProcessEnv,
  mockStdoutWrites,
  RESET,
  RED,
} from "./test-helpers.ts";
import {
  insertMail,
  insertSessionHistoryMessages,
  listNewMail,
  listSessionMail,
  listSavedSessions,
  listSessionRecords,
  loadSessionHistory,
  replaceSessionMessagesAndSummaries,
  replaceSessionHistory,
} from "./storage.ts";
import { listProcesses } from "./supervisor.ts";
import { appendConversation } from "./conversation.ts";

function addStoredSession({
  sessionId,
  startedAt,
  messages,
  transcript,
}: {
  sessionId: string;
  startedAt: number;
  messages: ModelMessage[];
  transcript: TranscriptEntry[];
}) {
  return replaceSessionHistory({
    sessionId,
    startedAt,
    messages,
    summaries: [],
    transcript,
  });
}

describe("forkSession", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ now: 1_234_567_890_000 });
  });

  it("copies the stored conversation into a new session", () => {
    mockSessionId("forked-session");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });
    replaceSessionMessagesAndSummaries({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      summaries: [{ compacted: "summary", compactedAt: 123, tokens: 456 }],
    });
    actions.usage.setRequestInputTokens(100);

    const result = forkSession("saved-session");

    assert.strictEqual(result, true);
    assert.strictEqual(getState().session.sessionId, "forked-session");
    assert.strictEqual(getState().session.startedAt, 1_234_567_890_000);
    assert.strictEqual(getState().session.forkedFromSessionId, "saved-session");
    assert.deepStrictEqual(getState().conversation.messages, [
      { role: "user", content: "hello" },
    ]);
    assert.deepStrictEqual(getState().conversation.summaries, [
      { compacted: "summary", compactedAt: 123, tokens: 456 },
    ]);
    assert.deepStrictEqual(getState().conversation.transcript, [
      { timestamp: 0, role: "user", message: "hello" },
    ]);
    assert.deepStrictEqual(getState().usage.requestInputTokens, {
      value: 100,
      stale: true,
      charLength: 0,
    });
  });

  it("writes the copy under the new id before returning", () => {
    mockSessionId("forked-session");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });

    forkSession("saved-session");

    assert.deepStrictEqual(loadSessionHistory("forked-session"), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });
    assert.deepStrictEqual(listSavedSessions(), [
      { sessionId: "forked-session", startedAt: 1_234_567_890_000 },
      { sessionId: "saved-session", startedAt: 1_000 },
    ]);
    assert.deepStrictEqual(getState().session.savedSessions, [
      { sessionId: "forked-session", startedAt: 1_234_567_890_000 },
      { sessionId: "saved-session", startedAt: 1_000 },
    ]);
  });

  it("leaves the source session's rows untouched", () => {
    mockSessionId("forked-session");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });

    forkSession("saved-session");
    appendConversation({
      messages: [{ role: "user", content: "next" }],
      transcript: [{ timestamp: 2, role: "user", message: "next" }],
    });

    assert.deepStrictEqual(loadSessionHistory("saved-session"), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });
    assert.deepStrictEqual(listSavedSessions(), [
      { sessionId: "forked-session", startedAt: 1_234_567_890_000 },
      { sessionId: "saved-session", startedAt: 1_000 },
    ]);
    assert.deepStrictEqual(loadSessionHistory("forked-session"), {
      messages: [
        { role: "user", content: "hello" },
        { role: "user", content: "next" },
      ],
      summaries: [],
      transcript: [
        { timestamp: 0, role: "user", message: "hello" },
        { timestamp: 2, role: "user", message: "next" },
      ],
    });
  });

  it("forks the conversation the process is in, including unpersisted messages", () => {
    mockSessionId("forked-session");
    appendConversation({
      messages: [{ role: "user", content: "mine" }],
      transcript: [{ timestamp: 1, role: "user", message: "mine" }],
    });

    const result = forkSession("test-uuid");

    assert.strictEqual(result, true);
    assert.deepStrictEqual(getState().conversation.messages, [
      { role: "user", content: "mine" },
    ]);
    assert.deepStrictEqual(loadSessionHistory("forked-session"), {
      messages: [{ role: "user", content: "mine" }],
      summaries: [],
      transcript: [{ timestamp: 1, role: "user", message: "mine" }],
    });
  });

  it("forks the same conversation into two independent branches", () => {
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    mockSessionId("first-fork");
    forkSession("saved-session");
    appendConversation({
      messages: [{ role: "user", content: "only in the first branch" }],
      transcript: [],
    });
    mockSessionId("second-fork");
    forkSession("saved-session");

    assert.deepStrictEqual(loadSessionHistory("first-fork"), {
      messages: [
        { role: "user", content: "hello" },
        { role: "user", content: "only in the first branch" },
      ],
      summaries: [],
      transcript: [],
    });
    assert.deepStrictEqual(loadSessionHistory("second-fork"), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [],
    });
  });

  it("prints the error and returns false when the session has no rows", () => {
    mockSessionId("forked-session");
    const getWrites = mockStdoutWrites();

    const result = forkSession("missing-session");

    assert.strictEqual(result, false);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ No conversation found with session id: missing-session${RESET}\n`,
      "\n",
    ]);
    assert.strictEqual(getState().session.sessionId, "test-uuid");
  });

  it("forks a session that is live in another process", () => {
    mockSessionId("forked-session");
    addSessionRow({
      sessionId: "other-process-session",
      cwd: "/other",
      startedAt: 1_000,
      lastAliveAt: 1_234_567_890_000,
      parentSessionId: null,
    });
    addStoredSession({
      sessionId: "other-process-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });

    const result = forkSession("other-process-session");

    assert.strictEqual(result, true);
    assert.deepStrictEqual(loadSessionHistory("forked-session"), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [],
    });
  });

  it("zeroes the per-session usage and registers the fork with its source", () => {
    mockSessionId("forked-session");
    registerSession("test-uuid");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    actions.usage.setModelUsageForSession({
      "main-model": [
        {
          date: 1_000,
          inputTokens: 10,
          outputTokens: 20,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      ],
    });

    forkSession("saved-session");

    assert.deepStrictEqual(getState().usage.modelUsageForSession, {});
    assert.deepStrictEqual(listSessions(), [
      {
        sessionId: "forked-session",
        cwd: "/test-cwd",
        parentSessionId: null,
        lastAliveAt: 1_234_567_890_000,
        isAlive: true,
        isSelf: true,
        prompt: null,
        isReadOnly: false,
        unreadMailCount: 0,
      },
    ]);
    assert.deepStrictEqual(
      listSessionRecords()?.map(
        ({ forkedFromSessionId }) => forkedFromSessionId,
      ),
      ["saved-session"],
    );
  });

  it("keeps the queued messages", () => {
    registerSession("test-uuid");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    actions.terminal.setEditorInputValue("second message\n");

    forkSession("saved-session");

    assert.strictEqual(
      getState().terminal.editorInputValue,
      "second message\n",
    );
  });

  it("kills the background processes of the session it leaves", () => {
    mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    registerSession("test-uuid");
    startBackgroundProcess("sleep 10");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });

    forkSession("saved-session");

    assert.deepStrictEqual(listProcesses(), []);
    assert.deepStrictEqual(signals, [
      { pid: -4_242, signal: 15 },
      { pid: -4_242, signal: 9 },
    ]);
  });

  it("leaves the mail addressed to the source with the source", () => {
    registerSession("test-uuid");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    insertMail({
      senderSessionId: "sender-session",
      recipients: ["saved-session"],
      body: "for the saved session",
      createdAt: 1_500,
    });

    forkSession("saved-session");

    assert.deepStrictEqual(listNewMail("forked-session"), []);
    assert.deepStrictEqual(listSessionMail("saved-session"), [
      {
        id: 1,
        senderSessionId: "sender-session",
        recipients: ["saved-session"],
        body: "for the saved session",
        createdAt: 1_500,
        delivered: false,
      },
    ]);
  });
});

describe("registerSession", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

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

describe("startSession", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("registers the session without mailing its parent that it started", () => {
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

    startSession();

    assert.deepStrictEqual(listSessions(), [
      {
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        parentSessionId: "parent-session",
        lastAliveAt: 0,
        isAlive: true,
        isSelf: true,
        prompt: null,
        isReadOnly: false,
        unreadMailCount: 0,
      },
    ]);
    assert.deepStrictEqual(getParentMailBodies("parent-session"), []);
  });

  it("refreshes the last heartbeat on each tick", () => {
    const callbacks = mockSetInterval();
    startSession();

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
  });

  it("draws a new id when the store already holds its own", () => {
    addSessionRow({
      sessionId: "test-uuid",
      cwd: "/other-cwd",
      startedAt: 0,
      lastAliveAt: 0,
      parentSessionId: null,
    });
    mockSessionIds(["test-uuid", "amber-tiger-lantern"]);

    startSession();

    assert.deepStrictEqual(
      listSessions()?.map((session) => session.sessionId),
      ["amber-tiger-lantern", "test-uuid"],
    );
    assert.deepStrictEqual(getState().session.sessionId, "amber-tiger-lantern");
  });

  it("draws a new id when a finished session still holds its own", () => {
    insertSessionHistoryMessages({
      sessionId: "test-uuid",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    mockSessionIds(["test-uuid", "amber-tiger-lantern"]);

    startSession();

    assert.deepStrictEqual(getState().session.sessionId, "amber-tiger-lantern");
  });

  it("keeps the id a parent handed it even when the store holds that id", () => {
    addSessionRow({
      sessionId: "test-uuid",
      cwd: "/other-cwd",
      startedAt: 0,
      lastAliveAt: 0,
      parentSessionId: null,
    });
    testProcessEnv._set("LASSO_SESSION_ID", "test-uuid");

    startSession();

    assert.deepStrictEqual(getState().session.sessionId, "test-uuid");
  });

  it("prints the errors and stops the heartbeat when the database fails", () => {
    mockFailingDatabase();
    const getWrites = mockStdoutWrites();
    const cleared: unknown[] = [];
    mock.method(globalThis, "clearInterval", (timer: unknown) => {
      cleared.push(timer);
    });
    const callbacks = mockSetInterval();

    startSession();
    callbacks[0]?.();

    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Failed to check the session id. Error: database is locked${RESET}\n`,
      `${RED}‼ Failed to register the session. Error: database is locked${RESET}\n`,
      `${RED}‼ Failed to update the session heartbeat. Error: database is locked${RESET}\n`,
    ]);
    assert.deepStrictEqual(cleared, [1]);
  });
});

describe("listSessions", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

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

describe("endSession", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("removes the session from the registry", () => {
    registerSession("test-uuid");

    endSession({ isTyped: false, isExiting: true });

    assert.deepStrictEqual(listSessions(), []);
  });

  it("stops the heartbeat", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    startSession();

    endSession({ isTyped: false, isExiting: true });

    assert.deepStrictEqual(callbacks, []);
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

describe("startNewSession", () => {
  beforeEach(() => {
    setupTestContext({ now: 42_000 });
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("begins a session with its own identity and an empty conversation", () => {
    mockSessionId("new-session-id");
    const previousSessionId = getState().session.sessionId;
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
    actions.conversation.setTranscript([
      { message: "hello", role: "user", timestamp: 1 },
    ]);
    actions.conversation.setLastUserMessage("hello");
    addStoredSession({
      sessionId: previousSessionId,
      startedAt: 42_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    registerSession(previousSessionId);
    mock.method(Date, "now", () => 99_000);

    startNewSession();

    const { session } = getState();
    assert.strictEqual(session.sessionId, "new-session-id");
    assert.strictEqual(session.startedAt, 99_000);
    assert.deepStrictEqual(getState().conversation, {
      messages: [],
      summaries: [],
      transcript: [],
      toolEditDiffs: [],
      lastUserMessage: null,
    });
  });

  it("restarts the heartbeat under the new session", () => {
    const callbacks = mockSetInterval();
    registerSession(getState().session.sessionId);
    mockSessionId("new-session-id");
    mock.method(Date, "now", () => 99_000);

    startNewSession();

    const heartbeatCallback = callbacks.at(-1);
    if (heartbeatCallback === undefined) throw new Error("no heartbeat");
    mock.method(Date, "now", () => 130_000);
    heartbeatCallback();

    assert.deepStrictEqual(listSessions(), [
      {
        sessionId: "new-session-id",
        cwd: "/test-cwd",
        parentSessionId: null,
        lastAliveAt: 130_000,
        isAlive: true,
        isSelf: true,
        prompt: null,
        isReadOnly: false,
        unreadMailCount: 0,
      },
    ]);
  });

  it("leaves the session it ended registered nowhere and its history intact", () => {
    mockSessionIds(["test-uuid", "new-session-id"]);
    const previousSessionId = getState().session.sessionId;
    addStoredSession({
      sessionId: previousSessionId,
      startedAt: 42_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    registerSession(previousSessionId);

    startNewSession();

    assert.deepStrictEqual(
      listSessions()?.map(({ sessionId }) => sessionId),
      [getState().session.sessionId],
    );
    assert.deepStrictEqual(loadSessionHistory(previousSessionId), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    assert.deepStrictEqual(
      getState().session.savedSessions.map(({ sessionId }) => sessionId),
      [previousSessionId],
    );
  });

  it("kills the background processes of the session it leaves", () => {
    const previousSessionId = getState().session.sessionId;
    mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    registerSession(previousSessionId);
    startBackgroundProcess("sleep 10");

    startNewSession();

    assert.deepStrictEqual(listProcesses(), []);
    assert.deepStrictEqual(signals, [
      { pid: -4_242, signal: 15 },
      { pid: -4_242, signal: 9 },
    ]);
  });

  it("keeps the queued messages", () => {
    actions.terminal.setEditorInputValue("second message\n");

    startNewSession();

    assert.strictEqual(
      getState().terminal.editorInputValue,
      "second message\n",
    );
  });
});
