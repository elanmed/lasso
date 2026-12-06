import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { deleteExpiredWebpageFiles, resumeFromSession } from "./session.ts";
import { actions, getState } from "./state.ts";
import { getWebpagesDir } from "./paths.ts";
import {
  setupTestContext,
  testFs,
  mockStdoutWrites,
  RESET,
  RED,
} from "./test-helpers.ts";
import { fsDeps } from "./deps.ts";
import {
  replaceSessionHistory,
  replaceSessionMessagesAndSummaries,
} from "./storage.ts";

describe("resumeFromSession", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ now: 1_234_567_890_000 });
  });

  it("loads messages, summaries and transcript into state and returns true", () => {
    actions.conversation.setMessages([{ role: "user", content: "old" }]);
    replaceSessionHistory({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      summaries: [],
      transcript: [{ timestamp: 0, role: "user", message: "hello" }],
    });
    replaceSessionMessagesAndSummaries({
      sessionStartDate: 1_000,
      sessionId: "saved-session",
      messages: [{ role: "user", content: "hello" }],
      summaries: [{ compacted: "summary", compactedAt: 123, tokens: 456 }],
    });
    actions.usage.setRequestInputTokens(100);

    const result = resumeFromSession(1_000);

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

    const result = resumeFromSession(1_000);

    assert.strictEqual(result, false);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ No conversation found with session start date: 1000${RESET}\n`,
      "\n",
    ]);
    assert.deepStrictEqual(getState().conversation.messages, []);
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
