import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import {
  listProcesses,
  readProcessOutput,
  runInBackground,
  stopAllProcesses,
  stopProcess,
  waitForProcess,
} from "./supervisor.ts";
import {
  mockBackgroundSpawn,
  mockProcessKill,
  testProcessEnv,
  mockSetTimeout,
  mockStdoutWrites,
  setupTestContext,
  startBackgroundProcess,
  YELLOW,
  RESET,
} from "./test-helpers.ts";

describe("supervisor", () => {
  beforeEach(() => {
    setupTestContext();
    stopAllProcesses();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("runs a command detached from the turn and reports it as running", () => {
    const { spawnCalls } = mockBackgroundSpawn();

    assert.strictEqual(runInBackground("sleep 10", { kind: "command" }), 4_242);
    assert.deepStrictEqual(spawnCalls, [
      {
        command: "sleep 10",
        options: {
          shell: "/bin/bash",
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      },
    ]);
    assert.deepStrictEqual(readProcessOutput(4_242), {
      stdout: "",
      stderr: "",
      isRunning: true,
      exitCode: null,
    });
  });

  it("feeds stdin and the given environment to the command", () => {
    const { spawnCalls, children } = mockBackgroundSpawn();
    testProcessEnv._set("PATH", "/usr/bin");

    runInBackground("lasso", {
      kind: "command",
      stdin: "hello",
      env: { LASSO_PARENT_SESSION_ID: "test-uuid" },
    });

    assert(children[0] !== undefined);
    assert.deepStrictEqual(spawnCalls, [
      {
        command: "lasso",
        options: {
          shell: "/bin/bash",
          detached: true,
          stdio: ["pipe", "pipe", "pipe"],
          env: {
            PATH: "/usr/bin",
            LASSO_API_KEY: "api-key",
            LASSO_PARENT_SESSION_ID: "test-uuid",
          },
        },
      },
    ]);
    assert.deepStrictEqual(children[0].stdin.writes, ["hello"]);
    assert.strictEqual(children[0].stdin.ended, true);
  });

  it("survives an error writing to the command's stdin", () => {
    const { children } = mockBackgroundSpawn();
    const id = startBackgroundProcess("lasso", {
      kind: "command",
      stdin: "hello",
    });
    assert(children[0] !== undefined);

    children[0].stdin.emit("error", new Error("EPIPE"));

    assert.deepStrictEqual(readProcessOutput(id), {
      stdout: "",
      stderr: "",
      isRunning: true,
      exitCode: null,
    });
  });

  it("captures stdout and stderr while the command runs", () => {
    const { children } = mockBackgroundSpawn();
    const id = startBackgroundProcess("printf hello");
    assert(children[0] !== undefined);

    children[0].stdout.emit("data", Buffer.from("hello "));
    children[0].stdout.emit("data", Buffer.from("world"));
    children[0].stderr.emit("data", Buffer.from("warning"));

    assert.deepStrictEqual(readProcessOutput(id), {
      stdout: "hello world",
      stderr: "warning",
      isRunning: true,
      exitCode: null,
    });
  });

  it("reports the exit code once the command exits", () => {
    const { children } = mockBackgroundSpawn();
    const id = startBackgroundProcess("exit 3");
    assert(children[0] !== undefined);

    children[0].stdout.emit("data", Buffer.from("done"));
    children[0].emit("exit", 3, null);

    assert.deepStrictEqual(readProcessOutput(id), {
      stdout: "done",
      stderr: "",
      isRunning: false,
      exitCode: 3,
    });
  });

  it("keeps only the last megabyte of each stream", () => {
    const { children } = mockBackgroundSpawn();
    const id = startBackgroundProcess("yes");
    assert(children[0] !== undefined);

    children[0].stdout.emit("data", Buffer.from("12345678"));
    children[0].stdout.emit("data", Buffer.from("x".repeat(1_048_576)));
    children[0].stdout.emit("data", Buffer.from("END"));
    children[0].stderr.emit("data", Buffer.from("y".repeat(2_097_152)));

    assert.deepStrictEqual(readProcessOutput(id), {
      stdout: `${"x".repeat(1_048_573)}END`,
      stderr: "y".repeat(1_048_576),
      isRunning: true,
      exitCode: null,
    });
  });

  it("stops a command with SIGTERM then SIGKILL when it ignores it", () => {
    mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    const timeouts = mockSetTimeout();
    const id = startBackgroundProcess("sleep 100");

    assert.strictEqual(stopProcess(id), true);
    assert.deepStrictEqual(signals, [{ pid: -4_242, signal: 15 }]);
    assert(timeouts[0] !== undefined);

    timeouts[0]();

    assert.deepStrictEqual(signals, [
      { pid: -4_242, signal: 15 },
      { pid: -4_242, signal: 9 },
    ]);
    assert.deepStrictEqual(readProcessOutput(id), {
      stdout: "",
      stderr: "",
      isRunning: true,
      exitCode: null,
    });
  });

  it("does not escalate when the command exits after SIGTERM", () => {
    const { children } = mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    const timeouts = mockSetTimeout();
    const id = startBackgroundProcess("npm run dev");
    assert(children[0] !== undefined);

    stopProcess(id);
    assert(timeouts[0] !== undefined);
    children[0].emit("exit", 0, null);
    timeouts[0]();

    assert.deepStrictEqual(signals, [{ pid: -4_242, signal: 15 }]);
    assert.deepStrictEqual(readProcessOutput(id), {
      stdout: "",
      stderr: "",
      isRunning: false,
      exitCode: 0,
    });
  });

  it("refuses a command it could not start", () => {
    mockBackgroundSpawn({ withPid: false });

    assert.strictEqual(runInBackground("nope", { kind: "command" }), null);
    assert.deepStrictEqual(listProcesses(), []);
  });

  it("leaves an exited command alone", () => {
    const { children } = mockBackgroundSpawn();
    const signals = mockProcessKill();
    const id = startBackgroundProcess("exit 0");
    assert(children[0] !== undefined);

    children[0].emit("exit", 0, null);

    assert.strictEqual(stopProcess(id), false);
    assert.deepStrictEqual(signals, []);
  });

  it("resolves with the output when the process exits", async () => {
    const { children } = mockBackgroundSpawn();
    const id = startBackgroundProcess("npm test");
    assert(children[0] !== undefined);

    const exited = waitForProcess(id);
    assert(exited !== null);
    children[0].stdout.emit("data", Buffer.from("passed"));
    children[0].emit("exit", 0, null);

    assert.deepStrictEqual(await exited, {
      stdout: "passed",
      stderr: "",
      isRunning: false,
      exitCode: 0,
    });
  });

  it("resolves immediately for a process that already exited", async () => {
    const { children } = mockBackgroundSpawn();
    const id = startBackgroundProcess("npm test");
    assert(children[0] !== undefined);
    children[0].emit("exit", 2, null);

    const exited = waitForProcess(id);
    assert(exited !== null);

    assert.deepStrictEqual(await exited, {
      stdout: "",
      stderr: "",
      isRunning: false,
      exitCode: 2,
    });
  });

  it("returns null when waiting on a process it does not know", () => {
    assert.strictEqual(waitForProcess(99), null);
  });

  it("lists every supervised process with its command and state", () => {
    const { children } = mockBackgroundSpawn();
    startBackgroundProcess("npm run dev");
    startBackgroundProcess("tail -f log");
    assert(children[1] !== undefined);

    children[1].emit("exit", 0, null);

    assert.deepStrictEqual(listProcesses(), [
      {
        pid: 4_242,
        command: "npm run dev",
        kind: "command",
        startedAt: 0,
        isRunning: true,
        exitCode: null,
      },
      {
        pid: 4_243,
        command: "tail -f log",
        kind: "command",
        startedAt: 0,
        isRunning: false,
        exitCode: 0,
      },
    ]);
  });

  it("returns null for a process it does not know", () => {
    assert.strictEqual(readProcessOutput(99), null);
  });

  it("records a process as a subagent when its kind says so", () => {
    mockBackgroundSpawn();

    const pid = runInBackground("node child.js", { kind: "subagent" });

    assert.deepStrictEqual(listProcesses(), [
      {
        pid: 4_242,
        command: "node child.js",
        kind: "subagent",
        startedAt: 0,
        isRunning: true,
        exitCode: null,
      },
    ]);
    assert.strictEqual(pid, 4_242);
  });

  it("evicts a retained process when the kernel reuses its pid", () => {
    const { children } = mockBackgroundSpawn({ pidStep: 0 });
    const pid = startBackgroundProcess("first");
    assert(children[0] !== undefined);
    children[0].emit("exit", 1, null);
    const getWrites = mockStdoutWrites();

    startBackgroundProcess("second");

    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ Pid 4242 was reused by a new process, evicting the old record${RESET}\n`,
    ]);
    assert.deepStrictEqual(listProcesses(), [
      {
        pid: 4_242,
        command: "second",
        kind: "command",
        startedAt: 0,
        isRunning: true,
        exitCode: null,
      },
    ]);
    assert.strictEqual(pid, 4_242);
  });

  it("stops every running process when the parent exits", () => {
    mockBackgroundSpawn({ pid: 4_242 });
    const signals = mockProcessKill();
    mockSetTimeout();
    startBackgroundProcess("npm run dev");
    startBackgroundProcess("npm run build");

    stopAllProcesses();

    assert.deepStrictEqual(signals, [
      { pid: -4_242, signal: 15 },
      { pid: -4_242, signal: 9 },
      { pid: -4_243, signal: 15 },
      { pid: -4_243, signal: 9 },
    ]);
  });
});
