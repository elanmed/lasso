import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  handOffTerminal,
  isLoadingStateActive,
  isStdinGated,
  isTerminalLoaned,
  mutedStdout,
  shouldMuteStdout,
  startLoadingState,
  stopLoadingState,
} from "./handoff.ts";
import { actions, getState } from "./state.ts";
import { print, printPromptFence } from "./printing.ts";
import {
  setupTestContext,
  handOffWithWritesSnapshot,
  mockStdoutWrites,
  mockStdinPauseResume,
  mockSetInterval,
  mockClearInterval,
  flushPromises,
  type StdinCall,
  BLUE,
  RESET,
} from "./test-helpers.ts";

function startMockedLoadingState() {
  const callbacks = mockSetInterval();
  mockClearInterval(callbacks);
  const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
  startLoadingState();
  return { callbacks, getWrites };
}

describe("handOffTerminal", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    stopLoadingState();
    mock.restoreAll();
  });

  it("loans the terminal for the callback only", async () => {
    const states: boolean[] = [];

    const result = await handOffTerminal(() => {
      states.push(isTerminalLoaned());
      return Promise.resolve(7);
    }, "keep-open");
    states.push(isTerminalLoaned());

    assert.strictEqual(result, 7);
    assert.deepStrictEqual(states, [true, false]);
  });

  it("stops the spinner for the callback and starts it again afterwards", async () => {
    actions.terminal.setIsInitializing(true);
    const { getWrites } = startMockedLoadingState();

    const activeDuringCallback = await handOffTerminal(() => {
      return Promise.resolve(isLoadingStateActive());
    }, "keep-open");

    assert.deepStrictEqual(
      { activeDuringCallback, activeAfter: isLoadingStateActive() },
      { activeDuringCallback: false, activeAfter: true },
    );
    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
      "\r| Initializing… (type to queue a message)",
    ]);
  });

  it("closes the stdin gate for the callback and opens it afterwards", async () => {
    const gatesDuringCallback: boolean[] = [];

    await handOffTerminal(() => {
      gatesDuringCallback.push(isStdinGated());
      return Promise.resolve(null);
    }, "close");
    await flushPromises();

    assert.deepStrictEqual(
      { gatesDuringCallback, gateAfterCallback: isStdinGated() },
      { gatesDuringCallback: [true], gateAfterCallback: false },
    );
  });

  it("reopens the stdin gate a tick after resuming stdin", async () => {
    await handOffTerminal(() => Promise.resolve(null), "close");
    const gateBeforeTick = isStdinGated();
    await flushPromises();

    assert.deepStrictEqual(
      { gateBeforeTick, gateAfterTick: isStdinGated() },
      { gateBeforeTick: true, gateAfterTick: false },
    );
  });

  it("pauses stdin while the callback runs when it closes the gate", async () => {
    const calls = mockStdinPauseResume();
    const callsDuringCallback: StdinCall[][] = [];

    await handOffTerminal(() => {
      callsDuringCallback.push([...calls]);
      return Promise.resolve(null);
    }, "close");

    assert.deepStrictEqual(callsDuringCallback, [["pause"]]);
    assert.deepStrictEqual(calls, ["pause", "resume"]);
  });

  it("leaves stdin flowing when the caller keeps the gate open", async () => {
    const calls = mockStdinPauseResume();

    await handOffTerminal(() => Promise.resolve(null), "keep-open");

    assert.deepStrictEqual(calls, []);
  });

  it("leaves the stdin gate open when the caller keeps it open", async () => {
    const gatesDuringCallback: boolean[] = [];

    await handOffTerminal(() => {
      gatesDuringCallback.push(isStdinGated());
      return Promise.resolve(null);
    }, "keep-open");

    assert.deepStrictEqual(
      { gatesDuringCallback, gateAfterCallback: isStdinGated() },
      { gatesDuringCallback: [false], gateAfterCallback: false },
    );
  });

  it("keeps the prompt fence", async () => {
    printPromptFence();
    const getWrites = mockStdoutWrites();

    await handOffTerminal(() => Promise.resolve(null), "close");

    assert.deepStrictEqual(getWrites(), []);
    assert.strictEqual(getState().terminal.canErasePromptFence, true);
  });

  it("holds a line printed during the callback until it returns", async () => {
    const getWrites = mockStdoutWrites();

    const { writesDuringCallback } = await handOffWithWritesSnapshot(
      getWrites,
      () => {
        print.info("held");
        return Promise.resolve(null);
      },
      "close",
    );

    assert.deepStrictEqual(writesDuringCallback, []);
    assert.deepStrictEqual(getWrites(), [`${BLUE}held${RESET}\n`]);
  });

  it("does not flush the held line again on a later handoff", async () => {
    const getWrites = mockStdoutWrites();

    await handOffTerminal(() => {
      print.info("held");
      return Promise.resolve(null);
    }, "keep-open");
    await handOffTerminal(() => Promise.resolve(null), "keep-open");

    assert.deepStrictEqual(getWrites(), [`${BLUE}held${RESET}\n`]);
  });

  it("restores the terminal when the callback rejects", async () => {
    const calls = mockStdinPauseResume();
    actions.terminal.setIsInitializing(true);
    const { getWrites } = startMockedLoadingState();

    await assert.rejects(
      handOffTerminal(() => {
        print.info("held");
        return Promise.reject(new Error("callback failed"));
      }, "close"),
      /callback failed/,
    );

    assert.deepStrictEqual(
      {
        isTerminalLoaned: isTerminalLoaned(),
        isLoadingStateActive: isLoadingStateActive(),
        stdinCalls: calls,
      },
      {
        isTerminalLoaned: false,
        isLoadingStateActive: true,
        stdinCalls: ["pause", "resume"],
      },
    );
    await flushPromises();
    assert.strictEqual(isStdinGated(), false);
    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
      `${BLUE}held${RESET}\n`,
      "\r| Initializing… (type to queue a message)",
    ]);
  });

  it("prints no spinner frames while headless", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsHeadless(true);
    actions.terminal.setIsInitializing(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    const stateDuringCallback = await handOffTerminal(
      () =>
        Promise.resolve({
          isTerminalLoaned: isTerminalLoaned(),
          isStdinGated: isStdinGated(),
        }),
      "close",
    );

    assert.deepStrictEqual(stateDuringCallback, {
      isTerminalLoaned: true,
      isStdinGated: true,
    });
    assert.deepStrictEqual(getWrites(), []);
  });
});

describe("startLoadingState", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    stopLoadingState();
    mock.restoreAll();
  });

  it("writes loadingStateFrames cyclically", () => {
    actions.config.setLoadingStateFrames(["a", "b", "c"]);
    const { callbacks, getWrites } = startMockedLoadingState();
    callbacks.forEach((cb) => cb());
    callbacks.forEach((cb) => cb());
    callbacks.forEach((cb) => cb());
    callbacks.forEach((cb) => cb());
    stopLoadingState();

    assert.deepStrictEqual(getWrites(), [
      "\ra",
      "\rb",
      "\rc",
      "\ra",
      "\rb",
      "\r \r",
    ]);
  });

  it("uses default loadingStateFrames when no frames are set", () => {
    const { callbacks, getWrites } = startMockedLoadingState();
    callbacks.forEach((cb) => cb());
    callbacks.forEach((cb) => cb());
    stopLoadingState();

    assert.deepStrictEqual(getWrites(), ["\r|", "\r/", "\r-", "\r \r"]);
  });

  it("does not start a second loading interval while one is active", () => {
    const { callbacks } = startMockedLoadingState();
    startLoadingState();

    assert.strictEqual(callbacks.length, 1);
  });

  it("restarts the frame counter when stopped then started", () => {
    actions.config.setLoadingStateFrames(["a", "b", "c"]);
    const { callbacks, getWrites } = startMockedLoadingState();
    callbacks.forEach((cb) => cb());
    stopLoadingState();
    startLoadingState();

    assert.deepStrictEqual(getWrites(), ["\ra", "\rb", "\r \r", "\ra"]);
  });

  it("erases the spinner line only once when stopped twice", () => {
    actions.config.setLoadingStateFrames(["a", "b", "c"]);
    const { getWrites } = startMockedLoadingState();
    stopLoadingState();
    stopLoadingState();

    assert.deepStrictEqual(getWrites(), ["\ra", "\r \r"]);
  });

  it("starts no loading state while the terminal is loaned", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    await handOffTerminal(() => {
      startLoadingState();
      return Promise.resolve(null);
    }, "close");

    assert.strictEqual(callbacks.length, 0);
    assert.deepStrictEqual(getWrites(), []);
    assert.strictEqual(isLoadingStateActive(), false);
  });

  it("writes the label after every frame while initializing", () => {
    actions.terminal.setIsInitializing(true);
    actions.config.setLoadingStateFrames(["a", "b"]);
    const { callbacks, getWrites } = startMockedLoadingState();
    callbacks.forEach((cb) => cb());
    stopLoadingState();

    assert.deepStrictEqual(getWrites(), [
      "\ra Initializing… (type to queue a message)",
      "\rb Initializing… (type to queue a message)",
      "\r                                         \r",
    ]);
  });

  it("writes no label outside initialization", () => {
    mockSetInterval();
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startLoadingState();

    assert.deepStrictEqual(getWrites(), ["\r|"]);
  });

  it("degrades the label's ellipsis in ascii mode", () => {
    mockSetInterval();
    actions.terminal.setIsInitializing(true);
    actions.config.setAsciiOnly(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startLoadingState();

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing~ (type to queue a message)",
    ]);
  });
});

describe("mutedStdout", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    stopLoadingState();
    mock.restoreAll();
  });

  it("passes output through normally", () => {
    const getWrites = mockStdoutWrites();
    mutedStdout.write("echo chars");
    assert.deepStrictEqual(getWrites().map(String), ["echo chars"]);
  });

  it("drops output while a terminal handoff is live", async () => {
    const getWrites = mockStdoutWrites();
    await handOffTerminal(() => {
      mutedStdout.write("echo chars");
      return Promise.resolve(null);
    }, "keep-open");
    assert.deepStrictEqual(getWrites(), []);
  });

  it("drops output while the loading state spinner is active", () => {
    mockSetInterval();
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
    startLoadingState();
    mutedStdout.write("echo chars");
    stopLoadingState();
    assert.deepStrictEqual(getWrites(), ["\r|", "\r \r"]);
  });
});

describe("shouldMuteStdout", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    stopLoadingState();
    mock.restoreAll();
  });

  it("is false initially", () => {
    assert.strictEqual(shouldMuteStdout(), false);
  });

  it("is true while the loading state spinner is active", () => {
    mockSetInterval();
    startLoadingState();
    assert.strictEqual(shouldMuteStdout(), true);
  });

  it("is true while a terminal handoff is live", async () => {
    let mutedDuringCallback: boolean | undefined;
    await handOffTerminal(() => {
      mutedDuringCallback = shouldMuteStdout();
      return Promise.resolve(null);
    }, "keep-open");
    assert.strictEqual(mutedDuringCallback, true);
  });
});
