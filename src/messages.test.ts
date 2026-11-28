import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  advanceCursorTo,
  purgeExpiredMessages,
  readNewMessages,
  removeSessionRecipients,
  sendMessage,
} from "./messages.ts";
import { registerSession } from "./sessions.ts";
import {
  mockFailingDatabase,
  mockStdoutWrites,
  setupTestContext,
  RED,
  RESET,
} from "./test-helpers.ts";

describe("messages", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe("database failures", () => {
    it("returns null and prints the error when sending fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(
        sendMessage({
          senderSessionId: "test-uuid",
          recipients: ["other-session"],
          body: "hello",
        }),
        null,
      );
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to send the message. Error: database is locked${RESET}\n`,
      ]);
    });

    it("returns null and prints the error when reading fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(readNewMessages("test-uuid"), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to read the message cursor. Error: database is locked${RESET}\n`,
      ]);
    });

    it("returns false and prints the error when advancing the cursor fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(advanceCursorTo(1, "test-uuid"), false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to advance the message cursor. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("sendMessage", () => {
    it("returns the id of the message it records", () => {
      assert.strictEqual(
        sendMessage({
          senderSessionId: "test-uuid",
          recipients: ["other-session"],
          body: "hello",
        }),
        1,
      );
      assert.strictEqual(
        sendMessage({
          senderSessionId: "test-uuid",
          recipients: ["other-session"],
          body: "again",
        }),
        2,
      );
    });
  });

  describe("readNewMessages", () => {
    it("returns messages addressed to the session", () => {
      sendMessage({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "hello",
      });

      assert.deepStrictEqual(readNewMessages("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          body: "hello",
          createdAt: 1_000,
        },
      ]);
    });

    it("returns a fanned out message once", () => {
      sendMessage({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid", "other-session"],
        body: "both",
      });

      assert.deepStrictEqual(readNewMessages("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          body: "both",
          createdAt: 1_000,
        },
      ]);
    });

    it("skips messages addressed to other sessions only", () => {
      sendMessage({
        senderSessionId: "test-uuid",
        recipients: ["other-session"],
        body: "not for me",
      });

      assert.deepStrictEqual(readNewMessages("test-uuid"), []);
    });

    it("skips messages at or before the cursor", () => {
      sendMessage({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "first",
      });
      sendMessage({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "second",
      });
      advanceCursorTo(1, "test-uuid");

      assert.deepStrictEqual(readNewMessages("test-uuid"), [
        {
          id: 2,
          senderSessionId: "test-uuid",
          body: "second",
          createdAt: 1_000,
        },
      ]);
    });
  });
});

describe("removeSessionRecipients", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
    registerSession("other-session");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("keeps a fanned out message readable by the remaining recipients", () => {
    sendMessage({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid", "other-session"],
      body: "both",
    });

    removeSessionRecipients("test-uuid");

    assert.deepStrictEqual(readNewMessages("other-session"), [
      {
        id: 1,
        senderSessionId: "test-uuid",
        body: "both",
        createdAt: 1_000,
      },
    ]);
    assert.deepStrictEqual(readNewMessages("test-uuid"), []);
  });

  it("removes a message addressed only to the exiting session", () => {
    sendMessage({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "only me",
    });

    removeSessionRecipients("test-uuid");

    assert.deepStrictEqual(readNewMessages("test-uuid"), []);
  });
});

describe("purgeExpiredMessages", () => {
  beforeEach(() => {
    setupTestContext();
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("deletes messages older than seven days", () => {
    mock.method(Date, "now", () => 1_000);
    sendMessage({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "expired",
    });

    mock.method(Date, "now", () => 1_000 + 1_000 * 60 * 60 * 24 * 7 + 1);
    sendMessage({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "recent",
    });

    purgeExpiredMessages();

    assert.deepStrictEqual(readNewMessages("test-uuid"), [
      {
        id: 2,
        senderSessionId: "test-uuid",
        body: "recent",
        createdAt: 1_000 + 1_000 * 60 * 60 * 24 * 7 + 1,
      },
    ]);
  });
});
