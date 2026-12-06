import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { initInbox, stageMail, waitForMailBatch } from "./inbox.ts";
import { sendMail } from "./mail.ts";
import { listNewMail } from "./storage.ts";
import { listSessions, registerSession } from "./sessions.ts";
import {
  BLUE,
  getParentMailBodies,
  GREY,
  mockClearInterval,
  mockFailingDatabase,
  mockSetInterval,
  mockStdoutWrites,
  RED,
  RESET,
  setupTestContext,
  testProcessEnv,
} from "./test-helpers.ts";

describe("initInbox", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("registers the session without mailing its parent that it started", () => {
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

    initInbox();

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
});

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
      `${GREY}other-session
first
other-session
second${RESET}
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
      `${GREY}other-session
first
other-session
second
third-session
third${RESET}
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
      `${GREY}other-session
first
other-session
second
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

describe("waitForMailBatch", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns true once mail arrives and stops polling", async () => {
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

    assert.strictEqual(await batch, true);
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
