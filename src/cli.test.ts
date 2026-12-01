import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { getCliOptionsOrExit, parseCliArgs } from "./cli.ts";
import {
  mockProcessExit,
  mockStderrWrites,
  mockStdoutWrites,
  setupTestContext,
} from "./test-helpers.ts";

describe("parseCliArgs", () => {
  it("returns the interactive defaults with no arguments", () => {
    assert.deepStrictEqual(parseCliArgs([]), {
      blocking: false,
      headless: false,
      model: null,
      readOnly: false,
      silent: false,
      waitForMail: false,
    });
  });

  it("enables headless for --headless", () => {
    assert.deepStrictEqual(parseCliArgs(["--headless"]), {
      blocking: false,
      headless: true,
      model: null,
      readOnly: false,
      silent: false,
      waitForMail: false,
    });
  });

  it("reads --blocking", () => {
    assert.deepStrictEqual(parseCliArgs(["--blocking"]), {
      blocking: true,
      headless: false,
      model: null,
      readOnly: false,
      silent: false,
      waitForMail: false,
    });
  });

  it("reads --silent and implies headless", () => {
    assert.deepStrictEqual(parseCliArgs(["--silent"]), {
      blocking: false,
      headless: true,
      model: null,
      readOnly: false,
      silent: true,
      waitForMail: false,
    });
  });

  it("implies headless for --wait-for-mail", () => {
    assert.deepStrictEqual(parseCliArgs(["--wait-for-mail"]), {
      blocking: false,
      headless: true,
      model: null,
      readOnly: false,
      silent: false,
      waitForMail: true,
    });
  });

  it("reads the value of --model", () => {
    assert.deepStrictEqual(parseCliArgs(["--model", "other-model"]), {
      blocking: false,
      headless: false,
      model: "other-model",
      readOnly: false,
      silent: false,
      waitForMail: false,
    });
  });

  it("reads flags and the model in any order", () => {
    assert.deepStrictEqual(
      parseCliArgs(["--read-only", "--model", "other-model", "--headless"]),
      {
        blocking: false,
        headless: true,
        model: "other-model",
        readOnly: true,
        silent: false,
        waitForMail: false,
      },
    );
  });

  it("returns null for an unknown flag", () => {
    assert.strictEqual(parseCliArgs(["--bogus"]), null);
  });

  it("returns null for a missing model value", () => {
    assert.strictEqual(parseCliArgs(["--model"]), null);
  });

  it("returns null for a flag consumed as the model value", () => {
    assert.strictEqual(parseCliArgs(["--model", "--headless"]), null);
  });

  it("returns null for a positional argument", () => {
    assert.strictEqual(parseCliArgs(["--headless", "task.txt"]), null);
  });
});

describe("getCliOptionsOrExit", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns the parsed options", () => {
    assert.deepStrictEqual(
      getCliOptionsOrExit(["--headless", "--model", "other-model"]),
      {
        blocking: false,
        headless: true,
        model: "other-model",
        readOnly: false,
        silent: false,
        waitForMail: false,
      },
    );
  });

  it("writes an unknown flag to stderr and exits one", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--bogus"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), ["Unknown option '--bogus'\n"]);
  });

  it("writes a positional argument to stderr and exits one", () => {
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--headless", "task.txt"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getStderrWrites(), [
      "Unexpected argument 'task.txt'. This command does not take positional arguments\n",
    ]);
  });
});
