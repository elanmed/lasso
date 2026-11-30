import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  confirmInboxDelivery,
  resolveUserInputOrInbox,
  stageMail,
  waitForMailBatch,
} from "./inbox.ts";
import { actions } from "./state.ts";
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
  flushPromises,
  makeTerminalRl,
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

describe("resolveUserInputOrInbox", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("cancels the pending question when mail wins so the next turn can be submitted", async () => {
    const { rl, input, callbacks } = setupMailWait();
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    const mailTurnPromise = resolveUserInputOrInbox({ isFirstInput: false });
    await flushPromises();
    sendTestMail();
    pollNow(callbacks);

    assert.strictEqual(
      await mailTurnPromise,
      "other-session at 1970-01-01T00:00:01.000Z:\nfirst",
    );
    const writes = getWrites().map((write) =>
      Buffer.isBuffer(write) ? write.toString() : write,
    );
    const mailBlockIdx = writes.findIndex((write) =>
      write.includes("Mail: 1 message from 1 session"),
    );
    assert.deepStrictEqual(
      writes.slice(mailBlockIdx + 1).filter((write) => write.includes("> ")),
      [],
    );

    const nextInputPromise = resolveUserInputOrInbox({ isFirstInput: false });
    await flushPromises();
    input.write("typed by user\n");

    assert.strictEqual(
      await withDeadline(
        nextInputPromise,
        "the input question never settled",
        1_000,
      ),
      "typed by user",
    );
    rl.close();
  });

  it("leaves the batch waiting while the user is typing", async () => {
    const { rl, input, callbacks } = setupMailWait();
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    const mailTurnPromise = resolveUserInputOrInbox({ isFirstInput: false });
    await flushPromises();
    input.write("half typed");
    await flushPromises();
    sendTestMail();
    pollNow(callbacks);

    assert.strictEqual(
      await withDeadline(mailTurnPromise, "the mail was delivered", 100),
      "the mail was delivered",
    );
    assert.deepStrictEqual(
      getWrites().filter((write) => write.includes("Mail:")),
      [],
    );

    input.write("\n");
    assert.strictEqual(
      await withDeadline(
        mailTurnPromise,
        "the input question never settled",
        1_000,
      ),
      "half typed",
    );

    const nextTurnPromise = resolveUserInputOrInbox({ isFirstInput: false });
    await flushPromises();
    pollNow(callbacks);

    assert.strictEqual(
      await withDeadline(
        nextTurnPromise,
        "the mail was never delivered",
        1_000,
      ),
      "other-session at 1970-01-01T00:00:01.000Z:\nfirst",
    );
    rl.close();
  });

  it("leaves the batch waiting while the editor is open", async () => {
    const { rl, callbacks } = setupMailWait();
    actions.terminal.setIsNonBlockingProcessOngoing(true);

    const mailTurnPromise = resolveUserInputOrInbox({ isFirstInput: false });
    await flushPromises();
    sendTestMail();
    pollNow(callbacks);

    assert.strictEqual(
      await withDeadline(mailTurnPromise, "the mail was delivered", 100),
      "the mail was delivered",
    );

    actions.terminal.setIsNonBlockingProcessOngoing(false);
    pollNow(callbacks);

    assert.strictEqual(
      await withDeadline(
        mailTurnPromise,
        "the mail was never delivered",
        1_000,
      ),
      "other-session at 1970-01-01T00:00:01.000Z:\nfirst",
    );
    rl.close();
  });
});

function setupMailWait() {
  const callbacks = mockSetInterval();
  mockClearInterval(callbacks);
  const { rl, input } = makeTerminalRl();
  return { rl, input, callbacks };
}

function sendTestMail() {
  sendMail({
    senderSessionId: "other-session",
    recipients: ["test-uuid"],
    body: "first",
  });
}

function pollNow(callbacks: (() => void)[]) {
  const poll = callbacks[0];
  assert(poll !== undefined);
  poll();
}

function withDeadline<T>(promise: Promise<T>, fallback: T, ms: number) {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      resolve(fallback);
    }, ms);
    void promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}
