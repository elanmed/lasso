import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  deleteExpiredWebpageFiles,
  forkSession,
  startNewSession,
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
  listSessionRecords,
  loadSessionHistory,
  replaceSessionMessagesAndSummaries,
} from "./storage.ts";
import { listProcesses } from "./supervisor.ts";
import { appendConversation } from "./conversation.ts";
import { listSessions, registerSession } from "./sessions.ts";

describe("forkSession", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ now: 1_234_567_890_000 });
  });

  it("copies the stored conversation into a new session", () => {
    mockShortId("forked-session");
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

    const result = forkSession({
      sourceSessionId: "saved-session",
      isTyped: false,
    });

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
    mockShortId("forked-session");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });

    forkSession({ sourceSessionId: "saved-session", isTyped: false });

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
    mockShortId("forked-session");
    addStoredSession({
      sessionId: "saved-session",
      startedAt: 1_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });

    forkSession({ sourceSessionId: "saved-session", isTyped: false });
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
    mockShortId("forked-session");
    appendConversation({
      messages: [{ role: "user", content: "mine" }],
      transcript: [{ timestamp: 1, role: "user", message: "mine" }],
    });

    const result = forkSession({
      sourceSessionId: "test-uuid",
      isTyped: false,
    });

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
    mockShortId("first-fork");
    forkSession({ sourceSessionId: "saved-session", isTyped: false });
    appendConversation({
      messages: [{ role: "user", content: "only in the first branch" }],
      transcript: [],
    });
    mockShortId("second-fork");
    forkSession({ sourceSessionId: "saved-session", isTyped: false });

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
    mockShortId("forked-session");
    const getWrites = mockStdoutWrites();

    const result = forkSession({
      sourceSessionId: "missing-session",
      isTyped: false,
    });

    assert.strictEqual(result, false);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ No conversation found with session id: missing-session${RESET}\n`,
      "\n",
    ]);
    assert.strictEqual(getState().session.sessionId, "test-uuid");
  });

  it("forks a session that is live in another process", () => {
    mockShortId("forked-session");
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

    const result = forkSession({
      sourceSessionId: "other-process-session",
      isTyped: false,
    });

    assert.strictEqual(result, true);
    assert.deepStrictEqual(loadSessionHistory("forked-session"), {
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [],
    });
  });

  it("zeroes the per-session usage and registers the fork with its source", () => {
    mockShortId("forked-session");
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

    forkSession({ sourceSessionId: "saved-session", isTyped: false });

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

    forkSession({ sourceSessionId: "saved-session", isTyped: false });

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

    forkSession({ sourceSessionId: "saved-session", isTyped: false });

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

    forkSession({ sourceSessionId: "saved-session", isTyped: false });

    assert.deepStrictEqual(listNewMail("forked-session"), []);
    assert.deepStrictEqual(listNewMail("saved-session"), [
      {
        id: 1,
        senderSessionId: "sender-session",
        recipients: ["saved-session"],
        body: "for the saved session",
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
      sessionId: previousSessionId,
      startedAt: 42_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    registerSession(previousSessionId);
    mock.method(Date, "now", () => 99_000);

    startNewSession({ isTyped: false });

    const { session } = getState();
    assert.strictEqual(session.sessionId, "new-session-id");
    assert.strictEqual(session.startedAt, 99_000);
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
      sessionId: previousSessionId,
      startedAt: 42_000,
      messages: [{ role: "user", content: "hello" }],
      transcript: [{ message: "hello", role: "user", timestamp: 1 }],
    });
    registerSession(previousSessionId);

    startNewSession({ isTyped: false });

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
