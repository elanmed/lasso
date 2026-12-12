import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { stageMail, waitForMail, waitForMailBatch } from "./inbox.ts";
import { sendMail } from "./mail.ts";
import { listNewMail } from "./storage.ts";
import { endSession, registerSession } from "./sessions.ts";
import {
  BLUE,
  BOLD,
  BOLD_RESET,
  GREY,
  mockClearInterval,
  mockFailingDatabase,
  mockSetInterval,
  mockSetTimeout,
  mockStdoutWrites,
  RED,
  RESET,
  setupTestContext,
} from "./test-helpers.ts";

describe("stageMail", () => {
  let database: DatabaseSync;

  beforeEach(() => {
    database = setupTestContext();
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

  it("returns the batch as one message, prints it, and moves the cursor past it", () => {
    const getWrites = mockStdoutWrites();

    const mailText = stageMail("test-uuid");

    assert.strictEqual(
      mailText,
      `other-session at 1970-01-01T00:00:01.000Z:
first

other-session at 1970-01-01T00:00:01.000Z:
second`,
    );
    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚑ You got Mail from 1 session${RESET}\n`,
      `${GREY}${BOLD}other-session${BOLD_RESET}: first
${BOLD}other-session${BOLD_RESET}: second${RESET}
`,
    ]);
    assert.deepStrictEqual(listNewMail("test-uuid"), []);
  });

  it("names every sender in the label", () => {
    sendMail({
      senderSessionId: "third-session",
      recipients: ["test-uuid"],
      body: "third",
    });
    const getWrites = mockStdoutWrites();

    stageMail("test-uuid");

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚑ You got Mail from 2 sessions${RESET}\n`,
      `${GREY}${BOLD}other-session${BOLD_RESET}: first
${BOLD}other-session${BOLD_RESET}: second
${BOLD}third-session${BOLD_RESET}: third${RESET}
`,
    ]);
  });

  it("injects a background process letter without a sender", () => {
    sendMail({
      senderSessionId: "test-uuid",
      recipients: ["test-uuid"],
      body: 'Process 4242 "pnpm test" exited with code 0.',
    });
    const getWrites = mockStdoutWrites();

    const mailText = stageMail("test-uuid");

    assert.strictEqual(
      mailText,
      `other-session at 1970-01-01T00:00:01.000Z:
first

other-session at 1970-01-01T00:00:01.000Z:
second

1970-01-01T00:00:01.000Z:
Process 4242 "pnpm test" exited with code 0.`,
    );
    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚑ You got Mail from 1 session and a background process${RESET}\n`,
      `${GREY}${BOLD}other-session${BOLD_RESET}: first
${BOLD}other-session${BOLD_RESET}: second
Process 4242 "pnpm test" exited with code 0.${RESET}
`,
    ]);
  });

  it("returns null and prints nothing when nothing is undelivered", () => {
    stageMail("test-uuid");
    const getWrites = mockStdoutWrites();

    assert.strictEqual(stageMail("test-uuid"), null);
    assert.deepStrictEqual(getWrites(), []);
  });

  it("delivers nothing once the session has ended", () => {
    endSession({ isTyped: false, isExiting: true });
    const getWrites = mockStdoutWrites();

    assert.strictEqual(stageMail("test-uuid"), null);
    assert.deepStrictEqual(getWrites(), []);
  });

  it("delivers nothing when the database fails", () => {
    mockFailingDatabase();
    const getWrites = mockStdoutWrites();

    assert.strictEqual(stageMail("test-uuid"), null);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Failed to read the mail. Error: database is locked${RESET}\n`,
    ]);
  });

  it("delivers nothing when the cursor cannot advance", () => {
    database.exec("PRAGMA query_only = ON");
    const getWrites = mockStdoutWrites();

    assert.strictEqual(stageMail("test-uuid"), null);
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Failed to advance the mail cursor. Error: attempt to write a readonly database${RESET}\n`,
    ]);
  });
});

function mockClearTimeout(callbacks: (() => void)[]) {
  mock.method(globalThis, "clearTimeout", () => {
    callbacks.length = 0;
  });
}

function sendTestMail(body: string) {
  sendMail({
    senderSessionId: "other-session",
    recipients: ["test-uuid"],
    body,
  });
}

describe("waitForMail", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("reports mail when mail arrives before the idle timeout", async () => {
    const intervals = mockSetInterval();
    const timeouts = mockSetTimeout();

    const wait = waitForMail({
      sessionId: "test-uuid",
      idleTimeoutMs: 600_000,
    });
    const poll = intervals[0];
    assert(poll !== undefined);
    poll();
    sendTestMail("first");
    poll();

    assert.strictEqual(await wait.promise, "mail");

    const fireTimeout = timeouts[0];
    assert(fireTimeout !== undefined);
    fireTimeout();

    assert.strictEqual(await wait.promise, "mail");
  });

  it("reports the idle timeout when it fires before mail arrives", async () => {
    const intervals = mockSetInterval();
    const timeouts = mockSetTimeout();

    const wait = waitForMail({
      sessionId: "test-uuid",
      idleTimeoutMs: 600_000,
    });
    const poll = intervals[0];
    assert(poll !== undefined);
    poll();
    const fireTimeout = timeouts[0];
    assert(fireTimeout !== undefined);
    fireTimeout();
    sendTestMail("too late");
    poll();

    assert.strictEqual(await wait.promise, "idleTimeout");
  });

  it("waits for mail forever when the idle timeout is null", async () => {
    const intervals = mockSetInterval();
    const timeouts = mockSetTimeout();

    const wait = waitForMail({ sessionId: "test-uuid", idleTimeoutMs: null });
    const poll = intervals[0];
    assert(poll !== undefined);
    poll();

    assert.deepStrictEqual(timeouts, []);
    assert.strictEqual(
      await Promise.race([wait.promise, Promise.resolve("pending" as const)]),
      "pending",
    );

    sendTestMail("first");
    poll();

    assert.strictEqual(await wait.promise, "mail");
  });

  it("does not report mail once the session has ended", async () => {
    const intervals = mockSetInterval();
    mockSetTimeout();

    const wait = waitForMail({ sessionId: "test-uuid", idleTimeoutMs: null });
    const poll = intervals[0];
    assert(poll !== undefined);
    endSession({ isTyped: false, isExiting: true });
    sendTestMail("first");
    poll();

    assert.strictEqual(
      await Promise.race([wait.promise, Promise.resolve("pending" as const)]),
      "pending",
    );
  });

  it("clears the poller and the idle timeout when stopped", () => {
    const intervals = mockSetInterval();
    const timeouts = mockSetTimeout();
    mockClearInterval(intervals);
    mockClearTimeout(timeouts);

    const wait = waitForMail({
      sessionId: "test-uuid",
      idleTimeoutMs: 600_000,
    });
    assert.strictEqual(intervals.length, 1);
    assert.strictEqual(timeouts.length, 1);

    wait.stop();

    assert.deepStrictEqual(intervals, []);
    assert.deepStrictEqual(timeouts, []);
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

  it("returns mail once mail arrives and stops polling", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);

    const batch = waitForMailBatch({
      sessionId: "test-uuid",
      idleTimeoutMs: 600_000,
    });
    const poll = callbacks[0];
    assert(poll !== undefined);
    poll();
    sendTestMail("first");
    poll();

    assert.strictEqual(await batch, "mail");
    assert.deepStrictEqual(callbacks, []);
  });

  it("returns the idle timeout when the wait times out", async () => {
    mockSetInterval();
    const timeouts = mockSetTimeout();

    const batch = waitForMailBatch({
      sessionId: "test-uuid",
      idleTimeoutMs: 600_000,
    });
    const fireTimeout = timeouts[0];
    assert(fireTimeout !== undefined);
    fireTimeout();

    assert.strictEqual(await batch, "idleTimeout");
  });

  it("returns null when the database fails", async () => {
    const callbacks = mockSetInterval();
    mockFailingDatabase();

    const batch = waitForMailBatch({
      sessionId: "test-uuid",
      idleTimeoutMs: null,
    });
    const poll = callbacks[0];
    assert(poll !== undefined);
    poll();

    assert.strictEqual(await batch, null);
  });
});
