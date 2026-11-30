import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { confirmInboxDelivery, stageMail, waitForMailBatch } from "./inbox.ts";
import { readNewMail, sendMail } from "./mail.ts";
import { registerSession } from "./sessions.ts";
import {
  BLUE,
  BOLD,
  BOLD_RESET,
  GREY,
  mockClearInterval,
  mockFailingDatabase,
  mockSetInterval,
  CLEAR_LINE,
  CR,
  mockPendingQuestion,
  mockStdoutWrites,
  RESET,
  setupTestContext,
} from "./test-helpers.ts";

describe("stageMail", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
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
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("prints the batch and returns it as one turn", () => {
    const mail = readNewMail("test-uuid");
    assert(mail !== null);
    const getWrites = mockStdoutWrites();

    const mailTurn = stageMail(mail);

    assert.strictEqual(
      mailTurn,
      `other-session at 1970-01-01T00:00:01.000Z:
first

other-session at 1970-01-01T00:00:01.000Z:
second`,
    );
    assert.deepStrictEqual(getWrites(), [
      `${BLUE}✉ ← ${BOLD}Mail: 2 messages from 1 session${BOLD_RESET}${RESET}\n${GREY}other-session at 1970-01-01T00:00:01.000Z:\nfirst\nother-session at 1970-01-01T00:00:01.000Z:\nsecond${RESET}\n`,
    ]);
  });

  it("starts the batch on a fresh line when a prompt is pending", () => {
    mockPendingQuestion();
    const mail = readNewMail("test-uuid");
    assert(mail !== null);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    stageMail(mail);

    assert.deepStrictEqual(getWrites(), [
      `${CR}${CLEAR_LINE}`,
      `${BLUE}✉ ← ${BOLD}Mail: 2 messages from 1 session${BOLD_RESET}${RESET}\n${GREY}other-session at 1970-01-01T00:00:01.000Z:\nfirst\nother-session at 1970-01-01T00:00:01.000Z:\nsecond${RESET}\n`,
    ]);
  });

  it("leaves the cursor alone until the turn succeeds", () => {
    const mail = readNewMail("test-uuid");
    assert(mail !== null);

    stageMail(mail);

    assert.deepStrictEqual(
      readNewMail("test-uuid")?.map((item) => item.body),
      ["first", "second"],
    );
  });
});

describe("confirmInboxDelivery", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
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
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("advances the cursor over the delivered batch", () => {
    const mail = readNewMail("test-uuid");
    assert(mail !== null);
    stageMail(mail);

    assert.strictEqual(confirmInboxDelivery("test-uuid"), true);
    assert.deepStrictEqual(readNewMail("test-uuid"), []);
  });

  it("does nothing when no batch was delivered", () => {
    assert.strictEqual(confirmInboxDelivery("test-uuid"), true);
    assert.deepStrictEqual(
      readNewMail("test-uuid")?.map((item) => item.body),
      ["first", "second"],
    );
  });
});

describe("waitForMailBatch", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns the batch once mail arrives and stops polling", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);

    const batch = waitForMailBatch("test-uuid");
    const poll = callbacks[0];
    assert(poll !== undefined);
    poll();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "first",
    });
    poll();

    assert.deepStrictEqual(await batch, [
      {
        id: 1,
        senderSessionId: "other-session",
        body: "first",
        createdAt: 1_000,
      },
    ]);
    assert.deepStrictEqual(callbacks, []);
  });

  it("returns null when the database fails", async () => {
    const callbacks = mockSetInterval();
    mockFailingDatabase();

    const batch = waitForMailBatch("test-uuid");
    const poll = callbacks[0];
    assert(poll !== undefined);
    poll();

    assert.strictEqual(await batch, null);
  });
});
