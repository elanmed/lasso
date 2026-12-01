import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  purgeExpiredMail,
  readSessionMail,
  reportToParent,
  sendMail,
} from "./mail.ts";
import { registerSession } from "./sessions.ts";
import { listNewMail, setLastReadMailId } from "./storage.ts";
import { actions } from "./state.ts";
import { setupTestContext, testProcessEnv } from "./test-helpers.ts";

describe("messages", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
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
});

describe("reportToParent", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("sends the note to the parent session", () => {
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

    assert.strictEqual(reportToParent("Started."), true);
    assert.deepStrictEqual(listNewMail("parent-session"), [
      {
        id: 1,
        senderSessionId: "test-uuid",
        recipients: ["parent-session"],
        body: "Started.",
        createdAt: 1_000,
      },
    ]);
  });

  it("sends nothing without a parent session", () => {
    assert.strictEqual(reportToParent("Started."), false);
    assert.deepStrictEqual(readSessionMail("test-uuid"), []);
  });

  it("sends nothing from a blocking subagent", () => {
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    actions.terminal.setIsBlocking(true);

    assert.strictEqual(reportToParent("Started."), false);
    assert.deepStrictEqual(listNewMail("parent-session"), []);
    assert.deepStrictEqual(readSessionMail("test-uuid"), []);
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
    setLastReadMailId("test-uuid", 1);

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

    assert.deepStrictEqual(listNewMail("test-uuid"), [
      {
        id: 2,
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "recent",
        createdAt: 1_000 + 1_000 * 60 * 60 * 24 * 7 + 1,
      },
    ]);
  });
});
