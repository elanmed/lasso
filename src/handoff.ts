import { Writable } from "node:stream";
import { processDeps } from "./deps.ts";
import { actions, getState, isApiStreamOngoing } from "./state.ts";
import { getUnicodeChar } from "./utils.ts";

export type StdinGate = "close" | "keep-open";

export function isTerminalLoaned() {
  return getState().terminal.isTerminalLoaned;
}

export function isStdinGated() {
  return getState().terminal.isStdinGateClosed;
}

export function isLoadingStateActive() {
  return getState().terminal.loadingStateTimeout !== null;
}

// https://stackoverflow.com/a/33500118
export const mutedStdout = new Writable({
  write(
    out: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ) {
    // The main purpose of this is to prevent keypresses from appearing to stdout
    // TODO: is there a cleaner way?
    if (shouldMuteStdout()) return callback();

    processDeps.stdout.write(out);
    callback();
  },
});

export function shouldMuteStdout() {
  return isLoadingStateActive() || isTerminalLoaned();
}

export function writeStdout(out: string) {
  if (isTerminalLoaned()) {
    actions.terminal.appendBufferedStdout(out);
    return;
  }
  processDeps.stdout.write(out);
}

export async function handOffTerminal<T>(
  cb: () => Promise<T>,
  stdinGate: StdinGate,
) {
  stopLoadingState();
  actions.terminal.setIsTerminalLoaned(true);
  if (stdinGate === "close") {
    actions.terminal.closeStdinGate();
    processDeps.stdin.pause();
  }
  function cleanup() {
    if (stdinGate === "close") {
      processDeps.stdin.resume();
      // keys typed while stdin was paused sit in the tty queue and arrive as
      // soon as it resumes, so keep the gate shut a tick to drop them
      processDeps.setImmediate(() => {
        actions.terminal.openStdinGate();
      });
    }
    actions.terminal.setIsTerminalLoaned(false);
    const held = getState().terminal.bufferedStdout;
    actions.terminal.clearBufferedStdout();
    if (held.length > 0) {
      writeStdout(held);
    }
    if (getState().terminal.isInitializing || isApiStreamOngoing()) {
      startLoadingState();
    }
  }

  const result = await cb();
  cleanup();
  return result;
}

export function startLoadingState() {
  if (getState().terminal.isHeadless) return;
  if (isTerminalLoaned()) return;
  if (isLoadingStateActive()) return;

  writeLoadingStateFrame();
  actions.terminal.setLoadingStateTimeout(
    setInterval(() => {
      writeLoadingStateFrame();
    }, getState().config.loadingStateFrameDuration),
  );
}

export function stopLoadingState() {
  const { loadingStateTimeout } = getState().terminal;
  if (loadingStateTimeout === null) return;

  clearInterval(loadingStateTimeout);
  actions.terminal.setLoadingStateTimeout(null);

  const { loadingStateFrames } = getState().config;
  const label = getLoadingStateLabel();
  const labelWidth = label === null ? 0 : label.length + 1;
  const lineLength = (loadingStateFrames[0]?.length ?? 0) + labelWidth;
  writeStdout(`\r${" ".repeat(lineLength)}\r`);
  actions.terminal.resetLoadingStateFrameIdx();
}

function getLoadingStateLabel() {
  if (getState().terminal.isInitializing) {
    return `Initializing${getUnicodeChar("…", getState().config.asciiOnly)} (type to queue a message)`;
  }
  return null;
}

function writeLoadingStateFrame() {
  const { loadingStateFrames } = getState().config;
  const frame = String(
    loadingStateFrames[
      getState().terminal.loadingStateFrameIdx % loadingStateFrames.length
    ],
  );
  const label = getLoadingStateLabel();
  writeStdout(`\r${label === null ? frame : `${frame} ${label}`}`);
  actions.terminal.incrementLoadingStateFrameIdx();
}
