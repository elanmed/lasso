import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  advanceCursorTo,
  purgeExpiredMail,
  readNewMail,
  readSessionMail,
  removeSessionRecipients,
  sendMail,
} from "./mail.ts";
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
        sendMail({
          senderSessionId: "test-uuid",
          recipients: ["other-session"],
          body: "hello",
        }),
        null,
      );
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to send the mail. Error: database is locked${RESET}\n`,
      ]);
    });

    it("returns null and prints the error when reading fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(readNewMail("test-uuid"), null);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to read the mail cursor. Error: database is locked${RESET}\n`,
      ]);
    });

    it("returns false and prints the error when advancing the cursor fails", () => {
      mockFailingDatabase();
      const getWrites = mockStdoutWrites();

      assert.strictEqual(advanceCursorTo(1, "test-uuid"), false);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to advance the mail cursor. Error: database is locked${RESET}\n`,
      ]);
    });
  });

  describe("sendMail", () => {
    it("returns the id of the message it records", () => {
      assert.strictEqual(
        sendMail({
          senderSessionId: "test-uuid",
          recipients: ["other-session"],
          body: "hello",
        }),
        1,
      );
      assert.strictEqual(
        sendMail({
          senderSessionId: "test-uuid",
          recipients: ["other-session"],
          body: "again",
        }),
        2,
      );
    });
  });

  describe("readNewMail", () => {
    it("returns messages addressed to the session", () => {
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "hello",
      });

      assert.deepStrictEqual(readNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          body: "hello",
          createdAt: 1_000,
        },
      ]);
    });

    it("returns a fanned out message once", () => {
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid", "other-session"],
        body: "both",
      });

      assert.deepStrictEqual(readNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          body: "both",
          createdAt: 1_000,
        },
      ]);
    });

    it("skips messages addressed to other sessions only", () => {
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["other-session"],
        body: "not for me",
      });

      assert.deepStrictEqual(readNewMail("test-uuid"), []);
    });

    it("skips messages at or before the cursor", () => {
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "first",
      });
      sendMail({
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "second",
      });
      advanceCursorTo(1, "test-uuid");

      assert.deepStrictEqual(readNewMail("test-uuid"), [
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

describe("readSessionMail", () => {
  beforeEach(() => {
    setupTestContext({ now: 1_000 });
    registerSession("test-uuid");
    registerSession("other-session");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns the mail the session sent and received, oldest first", () => {
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "ping",
    });
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["other-session"],
      body: "pong",
    });

    assert.deepStrictEqual(readSessionMail("test-uuid"), [
      {
        id: 1,
        direction: "received",
        senderSessionId: "other-session",
        body: "ping",
        createdAt: 1_000,
        delivered: false,
      },
      {
        id: 2,
        direction: "sent",
        recipients: ["other-session"],
        body: "pong",
        createdAt: 1_000,
      },
    ]);
  });

  it("counts a message the session sent to itself as sent", () => {
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "note to self",
    });

    assert.deepStrictEqual(readSessionMail("test-uuid"), [
      {
        id: 1,
        direction: "sent",
        recipients: ["test-uuid"],
        body: "note to self",
        createdAt: 1_000,
      },
    ]);
  });

  it("marks received mail up to the cursor as delivered", () => {
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "first",
    });
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "second",
    });
    advanceCursorTo(1, "test-uuid");

    assert.deepStrictEqual(readSessionMail("test-uuid"), [
      {
        id: 1,
        direction: "received",
        senderSessionId: "other-session",
        body: "first",
        createdAt: 1_000,
        delivered: true,
      },
      {
        id: 2,
        direction: "received",
        senderSessionId: "other-session",
        body: "second",
        createdAt: 1_000,
        delivered: false,
      },
    ]);
  });

  it("returns an empty array when the session has no mail", () => {
    assert.deepStrictEqual(readSessionMail("test-uuid"), []);
  });

  it("marks mail as undelivered when the session is not in the registry", () => {
    sendMail({
      senderSessionId: "other-session",
      recipients: ["unregistered-session"],
      body: "anyone?",
    });

    assert.deepStrictEqual(readSessionMail("unregistered-session"), [
      {
        id: 1,
        direction: "received",
        senderSessionId: "other-session",
        body: "anyone?",
        createdAt: 1_000,
        delivered: false,
      },
    ]);
  });

  it("returns null and prints the error when reading fails", () => {
    mockFailingDatabase();
    const getWrites = mockStdoutWrites();

    assert.strictEqual(readSessionMail("test-uuid"), null);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Failed to read the mail. Error: database is locked${RESET}\n`,
    ]);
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
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid", "other-session"],
      body: "both",
    });

    removeSessionRecipients("test-uuid");

    assert.deepStrictEqual(readNewMail("other-session"), [
      {
        id: 1,
        senderSessionId: "test-uuid",
        body: "both",
        createdAt: 1_000,
      },
    ]);
    assert.deepStrictEqual(readNewMail("test-uuid"), []);
  });

  it("removes a message addressed only to the exiting session", () => {
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "only me",
    });

    removeSessionRecipients("test-uuid");

    assert.deepStrictEqual(readNewMail("test-uuid"), []);
  });
});

describe("purgeExpiredMail", () => {
  beforeEach(() => {
    setupTestContext();
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("deletes messages older than seven days", () => {
    mock.method(Date, "now", () => 1_000);
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "expired",
    });

    mock.method(Date, "now", () => 1_000 + 1_000 * 60 * 60 * 24 * 7 + 1);
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: "recent",
    });

    purgeExpiredMail();

    assert.deepStrictEqual(readNewMail("test-uuid"), [
      {
        id: 2,
        senderSessionId: "test-uuid",
        body: "recent",
        createdAt: 1_000 + 1_000 * 60 * 60 * 24 * 7 + 1,
      },
    ]);
  });
});
