import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import { confirmInboxDelivery, deliverMessages } from "./inbox.ts";
import { readNewMessages, sendMessage } from "./messages.ts";
import { registerSession } from "./sessions.ts";
import { mockStdoutWrites, setupTestContext } from "./test-helpers.ts";

describe("deliverMessages", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
    sendMessage({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "first",
    });
    sendMessage({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "second",
    });
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("prints the batch and returns it as one turn", () => {
    const messages = readNewMessages("test-uuid");
    assert(messages !== null);
    const getWrites = mockStdoutWrites();

    const turn = deliverMessages({ messages });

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
    const messages = readNewMessages("test-uuid");
    assert(messages !== null);

    deliverMessages({ messages });

    assert.deepStrictEqual(
      readNewMessages("test-uuid")?.map((message) => message.body),
      ["first", "second"],
    );
  });
});

describe("confirmInboxDelivery", () => {
  beforeEach(() => {
    setupTestContext();
    mock.method(Date, "now", () => 1_000);
    registerSession("test-uuid");
    sendMessage({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "first",
    });
    sendMessage({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "second",
    });
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("advances the cursor over the delivered batch", () => {
    const messages = readNewMessages("test-uuid");
    assert(messages !== null);
    deliverMessages({ messages });

    assert.strictEqual(confirmInboxDelivery("test-uuid"), true);
    assert.deepStrictEqual(readNewMessages("test-uuid"), []);
  });

  it("does nothing when no batch was delivered", () => {
    assert.strictEqual(confirmInboxDelivery("test-uuid"), true);
    assert.deepStrictEqual(
      readNewMessages("test-uuid")?.map((message) => message.body),
      ["first", "second"],
    );
  });
});
