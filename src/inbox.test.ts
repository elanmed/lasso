import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { confirmInboxDelivery, deliverMail } from "./inbox.ts";
import { readNewMail, sendMail } from "./mail.ts";
import { registerSession } from "./sessions.ts";
import { mockStdoutWrites, setupTestContext } from "./test-helpers.ts";

describe("deliverMail", () => {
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

    const turn = deliverMail({ mail });

    assert.strictEqual(
      turn,
      `other-session at 1970-01-01T00:00:01.000Z:
first

other-session at 1970-01-01T00:00:01.000Z:
second`,
    );
    assert.deepStrictEqual(getWrites(), [
      `other-session at 1970-01-01T00:00:01.000Z:
first

other-session at 1970-01-01T00:00:01.000Z:
second
`,
    ]);
  });

  it("leaves the cursor alone until the turn succeeds", () => {
    const mail = readNewMail("test-uuid");
    assert(mail !== null);

    deliverMail({ mail });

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
    deliverMail({ mail });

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
