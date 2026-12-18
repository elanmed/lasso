import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { armDing, cancelDing } from "./ding.ts";
import { actions } from "./state.ts";
import {
  flushPromises,
  mockExecaCalls,
  mockStdoutWrites,
  mockSetTimeout,
  type MockTimeout,
  setupTestContext,
  RED,
  RESET,
} from "./test-helpers.ts";

function fireTimeout(timeout: MockTimeout | undefined) {
  assert(timeout !== undefined);
  timeout();
  return flushPromises();
}

describe("armDing", () => {
  beforeEach(() => {
    setupTestContext();
    actions.config.setDingOnIdle(true);
  });

  afterEach(() => {
    cancelDing();
    mock.restoreAll();
  });

  it("writes BEL once the default delay elapses", async () => {
    const getWrites = mockStdoutWrites();
    const timeouts = mockSetTimeout();

    armDing();
    assert.deepStrictEqual(
      timeouts.map(({ delay, isUnrefed }) => ({ delay, isUnrefed })),
      [{ delay: 3000, isUnrefed: true }],
    );
    assert.deepStrictEqual(getWrites(), []);

    await fireTimeout(timeouts[0]);

    assert.deepStrictEqual(getWrites(), ["\u0007"]);
  });

  it("waits the configured delay", () => {
    actions.config.setDingDelay(500);
    const timeouts = mockSetTimeout();

    armDing();

    assert.deepStrictEqual(
      timeouts.map(({ delay }) => delay),
      [500],
    );
  });

  it("writes BEL at once when the delay is zero", async () => {
    actions.config.setDingDelay(0);
    const getWrites = mockStdoutWrites();
    const timeouts = mockSetTimeout();

    armDing();
    await fireTimeout(timeouts[0]);

    assert.deepStrictEqual(getWrites(), ["\u0007"]);
  });

  it("replaces the pending ding when armed again", async () => {
    const getWrites = mockStdoutWrites();
    const timeouts = mockSetTimeout();

    armDing();
    armDing();
    const [first, second] = timeouts;

    await fireTimeout(first);
    assert.deepStrictEqual(getWrites(), []);

    await fireTimeout(second);
    assert.deepStrictEqual(getWrites(), ["\u0007"]);
  });

  it("writes no BEL and spawns nothing when the ding is off", () => {
    actions.config.setDingOnIdle(false);
    const getWrites = mockStdoutWrites();
    const commands: string[] = [];
    mockExecaCalls([], commands);
    const timeouts = mockSetTimeout();

    armDing();

    assert.deepStrictEqual(
      { timeouts, writes: getWrites(), commands },
      { timeouts: [], writes: [], commands: [] },
    );
  });

  it("spawns the ding command instead of writing BEL", async () => {
    actions.config.setDingCommand("afplay /System/Library/Sounds/Glass.aiff");
    const getWrites = mockStdoutWrites();
    const commands: string[] = [];
    const options: unknown[] = [];
    mockExecaCalls([{ stdout: "" }], commands, (_command, callOptions) => {
      options.push(callOptions);
    });
    const timeouts = mockSetTimeout();

    armDing();
    await fireTimeout(timeouts[0]);

    assert.deepStrictEqual(
      { commands, options, writes: getWrites() },
      {
        commands: ["afplay /System/Library/Sounds/Glass.aiff"],
        options: [{ shell: true }],
        writes: [],
      },
    );
  });

  it("prints the error when the ding command fails", async () => {
    actions.config.setDingCommand("afplay /nope.aiff");
    const getWrites = mockStdoutWrites();
    mockExecaCalls([{ error: new Error("afplay: command not found") }]);
    const timeouts = mockSetTimeout();

    armDing();
    await fireTimeout(timeouts[0]);

    assert.deepStrictEqual(getWrites(), [
      `${RED}‼ afplay: command not found${RESET}\n`,
    ]);
  });
});

describe("cancelDing", () => {
  beforeEach(() => {
    setupTestContext();
    actions.config.setDingOnIdle(true);
  });

  afterEach(() => {
    cancelDing();
    mock.restoreAll();
  });

  it("keeps the pending ding from sounding", async () => {
    const getWrites = mockStdoutWrites();
    const timeouts = mockSetTimeout();

    armDing();
    cancelDing();
    await fireTimeout(timeouts[0]);

    assert.deepStrictEqual(
      {
        isCleared: timeouts.map(({ isCleared }) => isCleared),
        writes: getWrites(),
      },
      { isCleared: [true], writes: [] },
    );
  });

  it("does nothing when no ding is pending", () => {
    const timeouts = mockSetTimeout();

    cancelDing();

    assert.deepStrictEqual(timeouts, []);
  });
});
