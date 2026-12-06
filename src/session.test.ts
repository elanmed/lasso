import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  deleteExpiredWebpageFiles,
  startNewSession,
  switchToSession,
} from "./session.ts";
import { actions, getState } from "./state.ts";
import { getWebpagesDir } from "./paths.ts";
import {
  addSessionRow,
  addStoredSession,
  mockBackgroundSpawn,
  mockProcessKill,
  mockSetInterval,
  mockShortId,
  setupTestContext,
  startBackgroundProcess,
  testFs,
  mockStdoutWrites,
  RESET,
  RED,
} from "./test-helpers.ts";
import { fsDeps } from "./deps.ts";
import {
  insertMail,
  listNewMail,
  listSavedSessions,
  loadSessionHistory,
  replaceSessionMessagesAndSummaries,
} from "./storage.ts";
import { listProcesses } from "./supervisor.ts";
import { appendConversation } from "./conversation.ts";
import { listSessions, registerSession } from "./sessions.ts";

describe("switchToSession", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ now: 1_234_567_890_000 });
  });

  it("loads messages, summaries and transcript into state and returns true", () => {
    actions.conversation.setMessages([{ role: "user", content: "old" }]);
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });
    replaceSessionMessagesAndSummaries({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      summaries: [{ compacted: "summary", compactedAt: 123, tokens: 456 }],
    });
    actions.usage.setRequestInputTokens(100);

    const result = switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });

    assert.strictEqual(result, true);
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

  it("prints the error and returns false when the session has no rows", () => {
    const getWrites = mockStdoutWrites();

    const result = switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });

    assert.strictEqual(result, false);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ No conversation found with session start date: 1000${RESET}\n`,
      "\n",
    ]);
    assert.deepStrictEqual(getState().conversation.messages, []);
  });
});

describe("switchToSession identity", () => {
  beforeEach(() => {
    setupTestContext({ now: 42_000 });
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("leaves the process in the session it resumed", () => {
    mockShortId("arriving-session-id");
    const arrivingSessionId = getState().session.sessionId;
    addStoredSession({
      sessionStartDate: 42_000,
      sessionId: arrivingSessionId,
      messages: [{ role: "user", content: "mine" }],
      transcript: [{ timestamp: 1, role: "user", message: "mine" }],
    });
    registerSession(arrivingSessionId);
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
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

    const result = switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });

    assert.strictEqual(result, true);
    assert.deepStrictEqual(getState().usage.modelUsageForSession, {});
    assert.strictEqual(getState().session.sessionId, "saved-session");
    assert.strictEqual(getState().session.sessionStartDate, 1_000);
    assert.deepStrictEqual(listSessions(), [
      {
        sessionId: "saved-session",
        cwd: "/test-cwd",
        parentSessionId: null,
        lastAliveAt: 42_000,
        isAlive: true,
        isSelf: true,
        prompt: null,
        isReadOnly: false,
        unreadMailCount: 0,
      },
    ]);
  });

  it("writes the resumed conversation in one place after the next message", () => {
    const arrivingSessionId = getState().session.sessionId;
    addStoredSession({
      sessionStartDate: 42_000,
      sessionId: arrivingSessionId,
      messages: [{ role: "user", content: "mine" }],
      transcript: [{ timestamp: 1, role: "user", message: "mine" }],
    });
    registerSession(arrivingSessionId);
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });

    switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });
    appendConversation({
      messages: [{ role: "user", content: "next" }],
      transcript: [{ timestamp: 2, role: "user", message: "next" }],
    });

    assert.deepStrictEqual(loadSessionHistory(1_000), {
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
    assert.deepStrictEqual(
      listSavedSessions()?.map(({ sessionStartDate }) => sessionStartDate),
      [42_000, 1_000],
    );
    assert.deepStrictEqual(loadSessionHistory(42_000), {
      messages: [{ role: "user", content: "mine" }],
      summaries: [],
      transcript: [{ timestamp: 1, role: "user", message: "mine" }],
    });
  });

  it("refuses a session that is live in another process", () => {
    const arrivingSessionId = getState().session.sessionId;
    addSessionRow({
      sessionId: "other-process-session",
      cwd: "/other",
      startedAt: 1_000,
      lastAliveAt: 42_000,
      parentSessionId: null,
    });
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "other-process-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    const getWrites = mockStdoutWrites();

    const result = switchToSession({
      sessionStartDate: 1_000,
      sessionId: "other-process-session",
      isTyped: false,
    });

    assert.strictEqual(result, false);
    assert.strictEqual(getState().session.sessionId, arrivingSessionId);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Session 1000 is running as other-process-session${RESET}\n`,
    ]);
  });

  it("refuses the session it is already in", () => {
    const arrivingSessionId = getState().session.sessionId;
    registerSession(arrivingSessionId);
    addStoredSession({
      sessionStartDate: 42_000,
      sessionId: arrivingSessionId,
      messages: [{ role: "user", content: "mine" }],
      transcript: [],
    });
    const getWrites = mockStdoutWrites();

    const result = switchToSession({
      sessionStartDate: 42_000,
      sessionId: arrivingSessionId,
      isTyped: false,
    });

    assert.strictEqual(result, false);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Already in session 42000${RESET}\n`,
    ]);
  });

  it("keeps the queued messages", () => {
    const arrivingSessionId = getState().session.sessionId;
    registerSession(arrivingSessionId);
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    actions.terminal.setEditorInputValue("second message\n");

    switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });

    assert.strictEqual(
      getState().terminal.editorInputValue,
      "second message\n",
    );
  });

  it("kills the background processes of the session it leaves", () => {
    const arrivingSessionId = getState().session.sessionId;
    mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    registerSession(arrivingSessionId);
    startBackgroundProcess("sleep 10");
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });

    switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });

    assert.deepStrictEqual(listProcesses(), []);
    assert.deepStrictEqual(signals, [
      { pid: -4_242, signal: 15 },
      { pid: -4_242, signal: 9 },
    ]);
  });

  it("delivers the mail addressed to the session it resumed", () => {
    const arrivingSessionId = getState().session.sessionId;
    registerSession(arrivingSessionId);
    addStoredSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      transcript: [],
    });
    insertMail({
      senderSessionId: "sender-session",
      recipients: ["saved-session"],
      body: "for the resumed session",
      createdAt: 1_500,
    });

    switchToSession({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      isTyped: false,
    });

    assert.deepStrictEqual(listNewMail("saved-session"), [
      {
        id: 1,
        senderSessionId: "sender-session",
        recipients: ["saved-session"],
        body: "for the resumed session",
        createdAt: 1_500,
      },
    ]);
  });
});

describe("deleteExpiredWebpageFiles", () => {
  beforeEach(() => {
    mock.restoreAll();
    setupTestContext({ now: 1_000_000_000_000 });
  });

  it("returns early when the webpages directory does not exist", async () => {
    await deleteExpiredWebpageFiles();
    assert.strictEqual(testFs._dirs.has(getWebpagesDir()), false);
  });

  it("logs and returns when reading the webpages directory fails", async () => {
    const webpagesDir = getWebpagesDir();
    testFs._dirs.add(webpagesDir);
    mock.method(fsDeps, "readdir", () => Promise.reject(new Error("EACCES")));
    const writes = mockStdoutWrites();

    await deleteExpiredWebpageFiles();

    assert.deepStrictEqual(writes(), [
      `${RED}‼ Failed to read ${webpagesDir}. Error: EACCES${RESET}\n`,
    ]);
  });

  it("deletes expired markdown and keeps recent or non-markdown files", async () => {
    const webpagesDir = getWebpagesDir();
    testFs._dirs.add(webpagesDir);
    const expiredPath = join(webpagesDir, "article-999900000000.md");
    const recentPath = join(webpagesDir, "article-999990000000.md");
    const otherExtensionPath = join(webpagesDir, "article-999900000000.html");
    const invalidTimestampPath = join(webpagesDir, "article-not-a-time.md");
    testFs._files.set(expiredPath, "expired");
    testFs._files.set(recentPath, "recent");
    testFs._files.set(otherExtensionPath, "html");
    testFs._files.set(invalidTimestampPath, "invalid");

    await deleteExpiredWebpageFiles();

    assert.deepStrictEqual(
      [...testFs._files.keys()],
      [recentPath, otherExtensionPath, invalidTimestampPath],
    );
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
    mockShortId("new-session-id");
    const previousSessionId = getState().session.sessionId;
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
    actions.conversation.setTranscript([
      { message: "hello", role: "user", timestamp: 1 },
    ]);
    actions.conversation.setHasPersistedHistory(true);
    addStoredSession({
      sessionStartDate: 42_000,
      sessionId: previousSessionId,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    registerSession(previousSessionId);
    mock.method(Date, "now", () => 99_000);

    startNewSession({ isTyped: false });

    const { session } = getState();
    assert.strictEqual(session.sessionId, "new-session-id");
    assert.strictEqual(session.sessionStartDate, 99_000);
    assert.deepStrictEqual(getState().conversation, {
      messages: [],
      summaries: [],
      transcript: [],
      toolEditDiffs: [],
      hasPersistedHistory: false,
    });
  });

  it("restarts the heartbeat under the new session", () => {
    const callbacks = mockSetInterval();
    registerSession(getState().session.sessionId);
    mockShortId("new-session-id");
    mock.method(Date, "now", () => 99_000);

    startNewSession({ isTyped: false });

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
    const previousSessionId = getState().session.sessionId;
    addStoredSession({
      sessionStartDate: 42_000,
      sessionId: previousSessionId,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    registerSession(previousSessionId);

    startNewSession({ isTyped: false });

    assert.deepStrictEqual(
      listSessions()?.map(({ sessionId }) => sessionId),
      [getState().session.sessionId],
    );
    assert.deepStrictEqual(loadSessionHistory(42_000), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    assert.deepStrictEqual(
      getState().session.savedSessions.map(
        ({ sessionStartDate }) => sessionStartDate,
      ),
      [42_000],
    );
  });

  it("kills the background processes of the session it leaves", () => {
    const previousSessionId = getState().session.sessionId;
    mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    registerSession(previousSessionId);
    startBackgroundProcess("sleep 10");

    startNewSession({ isTyped: false });

    assert.deepStrictEqual(listProcesses(), []);
    assert.deepStrictEqual(signals, [
      { pid: -4_242, signal: 15 },
      { pid: -4_242, signal: 9 },
    ]);
  });

  it("keeps the queued messages", () => {
    actions.terminal.setEditorInputValue("second message\n");

    startNewSession({ isTyped: false });

    assert.strictEqual(
      getState().terminal.editorInputValue,
      "second message\n",
    );
  });
});
