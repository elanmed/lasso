import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  formatProcessExitBody,
  formatSubagentExitBody,
  purgeExpiredMail,
  readSessionMail,
  reportProcessExit,
  reportToParent,
  sendMail,
} from "./mail.ts";
import { registerSession } from "./sessions.ts";
import { listNewMail, setLastReadMailId } from "./storage.ts";
import {
  addParentSessionRow,
  BOLD,
  BOLD_RESET,
  mockFailingDatabase,
  mockStdoutWrites,
  RED,
  RESET,
  setupTestContext,
  testProcessEnv,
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
    addParentSessionRow();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("sends the letter to the parent session", () => {
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

    assert.strictEqual(reportToParent("Changed a.ts."), true);
    assert.deepStrictEqual(listNewMail("parent-session"), [
      {
        id: 1,
        senderSessionId: "test-uuid",
        recipients: ["parent-session"],
        body: "Changed a.ts.",
        createdAt: 1_000,
      },
    ]);
  });

  it("sends nothing without a parent session", () => {
    assert.strictEqual(reportToParent("Changed a.ts."), false);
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
        delivered: false,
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

  it("counts the letter the harness sent the session as sent", () => {
    reportProcessExit({
      ownerSessionId: "test-uuid",
      body: formatProcessExitBody({
        pid: 12_345,
        kind: "command",
        command: "pnpm test",
        exitCode: 0,
        signal: null,
        stdout: "",
        stderr: "",
      }),
    });

    assert.deepStrictEqual(readSessionMail("test-uuid"), [
      {
        id: 1,
        direction: "sent",
        recipients: ["test-uuid"],
        body: `Process ${BOLD}12345${BOLD_RESET} "pnpm test" exited with code 0.`,
        createdAt: 1_000,
        delivered: false,
      },
    ]);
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

describe("formatProcessExitBody", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("names the pid, the quoted command and the exit code", () => {
    assert.strictEqual(
      formatProcessExitBody({
        pid: 12_345,
        kind: "command",
        command: "pnpm test",
        exitCode: 1,
        signal: null,
        stdout: "1 failing",
        stderr: "",
      }),
      `Process ${BOLD}12345${BOLD_RESET} "pnpm test" exited with code 1.`,
    );
  });

  it("names the signal when a signal ended the process", () => {
    assert.strictEqual(
      formatProcessExitBody({
        pid: 12_345,
        kind: "command",
        command: "pnpm test",
        exitCode: null,
        signal: "SIGKILL",
        stdout: "",
        stderr: "",
      }),
      `Process ${BOLD}12345${BOLD_RESET} "pnpm test" was killed by signal SIGKILL.`,
    );
  });
});

describe("formatSubagentExitBody", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("names the idle close when the child waited ten idle minutes", () => {
    assert.strictEqual(
      formatSubagentExitBody("ab12cd", {
        pid: 12_345,
        kind: "subagent",
        command: "node child.js",
        exitCode: 124,
        signal: null,
        stdout: "",
        stderr: "",
      }),
      `Subagent ${BOLD}ab12cd${BOLD_RESET} (pid 12345) closed after 10 idle minutes with no mail.`,
    );
  });

  it("names the child session id, its pid and a zero exit code", () => {
    assert.strictEqual(
      formatSubagentExitBody("ab12cd", {
        pid: 12_345,
        kind: "subagent",
        command: "node child.js",
        exitCode: 0,
        signal: null,
        stdout: "",
        stderr: "",
      }),
      `Subagent ${BOLD}ab12cd${BOLD_RESET} (pid 12345) exited with code 0.`,
    );
  });

  it("names the child session id, its pid and a failing exit code", () => {
    assert.strictEqual(
      formatSubagentExitBody("ab12cd", {
        pid: 12_345,
        kind: "subagent",
        command: "node child.js",
        exitCode: 1,
        signal: null,
        stdout: "",
        stderr: "",
      }),
      `Subagent ${BOLD}ab12cd${BOLD_RESET} (pid 12345) exited with code 1.`,
    );
  });

  it("names the signal when a signal ended the child", () => {
    assert.strictEqual(
      formatSubagentExitBody("ab12cd", {
        pid: 12_345,
        kind: "subagent",
        command: "node child.js",
        exitCode: null,
        signal: "SIGKILL",
        stdout: "",
        stderr: "",
      }),
      `Subagent ${BOLD}ab12cd${BOLD_RESET} (pid 12345) was killed by signal SIGKILL.`,
    );
  });
});

describe("reportProcessExit", () => {
  beforeEach(() => {
    setupTestContext({ now: 1_000 });
    registerSession("test-uuid");
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("writes a letter from the owning session to itself", () => {
    assert.strictEqual(
      reportProcessExit({ ownerSessionId: "test-uuid", body: "Finished." }),
      true,
    );
    assert.deepStrictEqual(listNewMail("test-uuid"), [
      {
        id: 1,
        senderSessionId: "test-uuid",
        recipients: ["test-uuid"],
        body: "Finished.",
        createdAt: 1_000,
      },
    ]);
  });

  it("prints the error and returns false when the letter cannot be written", () => {
    const getWrites = mockStdoutWrites();
    mockFailingDatabase();

    assert.strictEqual(
      reportProcessExit({ ownerSessionId: "test-uuid", body: "Finished." }),
      false,
    );
    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ Failed to send the mail. Error: database is locked${RESET}\n`,
    ]);
  });
});
