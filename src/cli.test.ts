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
      mode: "interactive",
      model: null,
      readOnly: false,
    });
  });

  it("reads oneshot mode", () => {
    assert.deepStrictEqual(parseCliArgs(["--mode", "oneshot"]), {
      mode: "oneshot",
      model: null,
      readOnly: false,
    });
  });

  it("reads listen mode", () => {
    assert.deepStrictEqual(parseCliArgs(["--mode", "listen"]), {
      mode: "listen",
      model: null,
      readOnly: false,
    });
  });

  it("reads interactive mode", () => {
    assert.deepStrictEqual(parseCliArgs(["--mode", "interactive"]), {
      mode: "interactive",
      model: null,
      readOnly: false,
    });
  });

  it("reads the value of --model", () => {
    assert.deepStrictEqual(parseCliArgs(["--model", "other-model"]), {
      mode: "interactive",
      model: "other-model",
      readOnly: false,
    });
  });

  it("reads flags and the model in any order", () => {
    assert.deepStrictEqual(
      parseCliArgs([
        "--readOnly",
        "--model",
        "other-model",
        "--mode",
        "listen",
      ]),
      {
        mode: "listen",
        model: "other-model",
        readOnly: true,
      },
    );
  });

  it("reads --readOnly", () => {
    assert.deepStrictEqual(parseCliArgs(["--readOnly"]), {
      mode: "interactive",
      model: null,
      readOnly: true,
    });
  });

  it("returns null for the old --read-only spelling", () => {
    assert.strictEqual(parseCliArgs(["--read-only"]), null);
  });

  it("reads --readOnly", () => {
    assert.deepStrictEqual(parseCliArgs(["--readOnly"]), {
      mode: "interactive",
      model: null,
      readOnly: true,
    });
  });

  it("returns null for the old --read-only spelling", () => {
    assert.strictEqual(parseCliArgs(["--read-only"]), null);
  });

  it("returns null for an unknown mode", () => {
    assert.strictEqual(parseCliArgs(["--mode", "serve"]), null);
  });

  it("returns null for a missing mode value", () => {
    assert.strictEqual(parseCliArgs(["--mode"]), null);
  });

  it("returns null for an unknown flag", () => {
    assert.strictEqual(parseCliArgs(["--bogus"]), null);
  });

  it("returns null for the removed --blocking flag", () => {
    assert.strictEqual(parseCliArgs(["--blocking"]), null);
  });

  it("returns null for a missing model value", () => {
    assert.strictEqual(parseCliArgs(["--model"]), null);
  });

  it("returns null for a flag consumed as the model value", () => {
    assert.strictEqual(parseCliArgs(["--model", "--mode"]), null);
  });

  it("returns null for a positional argument", () => {
    assert.strictEqual(parseCliArgs(["--mode", "listen", "task.txt"]), null);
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
      getCliOptionsOrExit(["--mode", "oneshot", "--model", "other-model"]),
      {
        mode: "oneshot",
        model: "other-model",
        readOnly: false,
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

  it("writes an unknown mode to stderr and exits one", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--mode", "serve"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [
      "Unknown mode 'serve': expected interactive, listen or oneshot\n",
    ]);
  });

  it("writes a positional argument to stderr and exits one", () => {
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--mode", "listen", "task.txt"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getStderrWrites(), [
      "Unexpected argument 'task.txt'. This command does not take positional arguments\n",
    ]);
  });
});
