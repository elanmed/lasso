import os from "node:os";
import { stdin } from "node:process";
import {
  tryCatchAsync,
  getMessageFromError,
  assertAtRuntime,
  tryCatch,
  normalizeNewline,
  getMaxColLength,
  shouldDisableColor,
  getDurationColor,
  getPrettyDuration,
  type Color,
  bold,
  wrapInColor,
  formatCount,
} from "./utils.ts";
import { actions, getState, isApiStreamOngoing } from "./state.ts";
import { getTempFilePath } from "./paths.ts";
import { childProcessDeps, fsDeps, processDeps } from "./deps.ts";

export function getUnicodeChar(char: string) {
  const map = {
    ["⚙"]: "*",
    ["┊"]: "|",
    ["…"]: "~",
    ["━"]: "=",
    ["▲"]: "!",
    ["‼"]: "!",
    ["⚗"]: ">",
    ["⚑"]: "@",
    ["→"]: ">",
    ["←"]: "<",
  };
  assertAtRuntime(char in map);
  const replacement = map[char as keyof typeof map];
  if (getState().config.asciiOnly) return replacement;
  return char;
}

export function truncateExactLine(str: string, padding = 0) {
  const maxLen = Math.max(1, getMaxColLength() - padding);
  const trimmedStr = str.trim();
  const newlineIdx = trimmedStr.indexOf("\n");
  const ellipsis = getUnicodeChar("…");

  const firstLine = (() => {
    if (newlineIdx === -1) return trimmedStr;
    return trimmedStr.substring(0, newlineIdx).trim();
  })();

  if (newlineIdx !== -1) {
    return firstLine
      .substring(0, maxLen - 1)
      .trimEnd()
      .concat(ellipsis);
  }

  if (firstLine.length <= maxLen) {
    return firstLine;
  }

  return firstLine
    .substring(0, maxLen - 1)
    .trimEnd()
    .concat(ellipsis);
}

interface PrintOpts {
  appendNewline?: boolean;
  whileBuffering?: boolean;
  skipPrefix?: boolean;
}

export const print = {
  doing: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint(getUnicodeChar("⚗"))(text, "purple", opts),
  error: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint(getUnicodeChar("‼"), { isDiagnostic: true })(
      text,
      "red",
      opts,
    ),
  info: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint()(text, "blue", opts),
  tool: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint(getUnicodeChar("⚙"))(text, "blue", opts),
  mail: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint(getUnicodeChar("⚑"))(text, "blue", opts),
  infoSubtle: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint()(text, "grey", opts),
  warning: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint(getUnicodeChar("▲"), { isDiagnostic: true })(
      text,
      "yellow",
      opts,
    ),
  plain: (text: string, opts: PrintOpts = {}) =>
    buildColorPrint()(text, "none", opts),
  headless: (text: string) => {
    if (text === "") return;
    if (getState().terminal.isSilent) return;
    processDeps.stdout.write(text);
  },
};

export function buildColorPrint(
  prefix = "",
  { isDiagnostic = false }: { isDiagnostic?: boolean } = {},
) {
  return function colorPrint(text: string, color: Color, opts: PrintOpts = {}) {
    const resolvedPrefix = (() => {
      if (opts.skipPrefix === true) return "";
      if (prefix === "") return "";
      return prefix.concat(" ");
    })();

    const out = (() => {
      const suffix = opts.appendNewline === false ? "" : "\n";
      if (color === "none" || shouldDisableColor()) {
        return `${resolvedPrefix}${text}${suffix}`;
      }
      return `${wrapInColor(`${resolvedPrefix}${text}`, color)}${suffix}`;
    })();

    if (getState().terminal.isHeadless) {
      if (isDiagnostic) {
        processDeps.stderr.write(out);
      }
      return;
    }

    if (opts.whileBuffering === true) {
      processDeps.stdout.write(out);
      return;
    }

    const { isNonBlockingProcessOngoing } = getState().terminal;
    if (isNonBlockingProcessOngoing) {
      actions.terminal.appendBufferedStdoutWhileEditorOpen(out);
      actions.terminal.appendStdoutTail(out);
      return;
    }

    const wasSpinnerActive = getState().terminal.loadingStateTimeout !== null;
    stopLoadingState();
    processDeps.stdout.write(out);
    if (wasSpinnerActive) startLoadingState();
    actions.terminal.appendStdoutTail(out);
  };
}

export const colorPrint = buildColorPrint();

export function printNewline() {
  if (getState().terminal.stdoutTail.endsWith("\n\n")) return;
  colorPrint("", "none");
}

export function successWithSpacing(cb: () => void) {
  printNewline();
  cb();
  printNewline();
}

export function errorWithSpacing(cb: () => void) {
  cb();
  printNewline();
}

export function startInitializingLoadingState() {
  const startTime = process.hrtime.bigint();
  startLoadingState();
  return startTime;
}

export function finishInitializingLoadingState(startTime: bigint) {
  stopLoadingState();
  if (getState().config.suppressStartupDurations) return;

  const endTime = process.hrtime.bigint();
  const duration = getPrettyDuration(startTime, endTime, {
    includeMicroseconds: true,
  });
  colorPrint(
    `Initialized in ${duration}`,
    getDurationColor(startTime, endTime),
  );
}

export function startLoadingState() {
  if (getState().terminal.isHeadless) return;
  if (getState().terminal.isNonBlockingProcessOngoing) return;
  if (getState().terminal.loadingStateTimeout !== null) return;

  writeLoadingStateFrame();
  const timeout = setInterval(() => {
    writeLoadingStateFrame();
  }, getState().config.loadingStateFrameDuration);
  actions.terminal.setLoadingStateTimeout(timeout);
}

function getLoadingStateLabel() {
  if (getState().terminal.isInitializing) {
    return `Initializing${getUnicodeChar("…")} (type to queue a message)`;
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
  processDeps.stdout.write(`\r${label === null ? frame : `${frame} ${label}`}`);
  actions.terminal.incrementLoadingStateFrameIdx();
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
  processDeps.stdout.write(`\r${" ".repeat(lineLength)}\r`);
  actions.terminal.resetLoadingStateFrameIdx();
}

export function printSessionStartDate() {
  print.info(
    `Resume this session with /resume ${String(getState().session.sessionStartDate)}`,
  );
}

interface FencePrintOpts {
  showSessionInfo?: boolean;
  color?: Color;
}

export function wrapInFence(text: string) {
  const fence = getUnicodeChar("━").repeat(2);
  return `${fence} ${text} ${fence}`;
}

export function getFenceSessionLine(
  text: string,
  sessionInfoSegments: (() => string)[],
) {
  const fenceCharsLen = 6;
  const availCol = getMaxColLength();

  let accumulatedCol = fenceCharsLen;
  let sessionInfo = "";

  const fittedHeader = truncateExactLine(text, fenceCharsLen);

  sessionInfo += bold(fittedHeader);
  accumulatedCol += fittedHeader.length;

  for (const sessionInfoSegment of sessionInfoSegments) {
    const sessionInfoSegmentText = ` (${sessionInfoSegment()})`;
    if (accumulatedCol + sessionInfoSegmentText.length > availCol) {
      return sessionInfo;
    }
    sessionInfo += sessionInfoSegmentText;
    accumulatedCol += sessionInfoSegmentText.length;
  }

  return sessionInfo;
}

function buildFenceLine(text: string) {
  const fenceCharsLen = 6;
  return wrapInFence(bold(truncateExactLine(text, fenceCharsLen)));
}

export function createFencePrint({
  sessionInfoSegments,
}: {
  sessionInfoSegments: (() => string)[];
}) {
  return function fencePrint(text: string, opts: FencePrintOpts = {}) {
    const showSessionInfo = opts.showSessionInfo ?? false;

    const line = (() => {
      if (!showSessionInfo) return buildFenceLine(text);
      return wrapInFence(getFenceSessionLine(text, sessionInfoSegments));
    })();

    colorPrint(line, opts.color ?? "grey");
  };
}

const erasePromptLineSequence = "\x1b[1A\x1b[0J";

export function printPromptFence() {
  colorPrint(buildFenceLine("Input"), "yellow");
  actions.terminal.setCanErasePromptFence(true);
}

export function erasePromptFence() {
  const canErasePromptFence = getState().terminal.canErasePromptFence;
  actions.terminal.setCanErasePromptFence(false);
  if (!canErasePromptFence) return;
  if (!processDeps.stdout.isTTY()) return;
  processDeps.stdout.write(erasePromptLineSequence.repeat(2));
}

interface TempFilePathOptions {
  pathPrefix?: string | undefined;
  extension?: string | undefined;
}

export interface CreateTempFileFromPathArgs extends TempFilePathOptions {
  initialContentPath: string;
  initialContentStr?: never;
}

export interface CreateTempFileFromStringArgs extends TempFilePathOptions {
  initialContentPath?: never;
  initialContentStr: string;
}

export type CreateTempFileArgs =
  CreateTempFileFromPathArgs | CreateTempFileFromStringArgs;

export async function createTempFile(args: CreateTempFileArgs) {
  const { pathPrefix, initialContentPath, initialContentStr, extension } = args;
  const tempFile = getTempFilePath({ pathPrefix, extension });

  if (initialContentPath !== undefined) {
    const existsResult = tryCatch(() => fsDeps.existsSync(initialContentPath));
    if (!existsResult.ok) {
      print.error(
        `Failed to create a temp file with content from path ${initialContentPath}. Error: ${getMessageFromError(existsResult.error)}`,
      );
      return null;
    }
    if (!existsResult.value) {
      const writeResult = await tryCatchAsync(fsDeps.writeFile(tempFile, ""));
      if (!writeResult.ok) {
        print.error(
          `Failed to write an empty temp file. Error: ${getMessageFromError(writeResult.error)}`,
        );
        return null;
      }
      return tempFile;
    }

    const statResult = await tryCatchAsync(fsDeps.stat(initialContentPath));
    if (!statResult.ok) {
      print.error(
        `Could not stat ${initialContentPath}, ignoring. Error: ${getMessageFromError(statResult.error, { forceSingleLine: true })}`,
      );
      return null;
    }
    if (statResult.value.isDirectory()) return null;

    const readResult = await tryCatchAsync(
      fsDeps.readFile(initialContentPath, "utf8"),
    );
    if (!readResult.ok) {
      print.error(
        `Failed to read the content from path ${initialContentPath} to prepopulate a temp file. Error: ${getMessageFromError(readResult.error)}`,
      );
      return null;
    }

    const writeResult = await tryCatchAsync(
      fsDeps.writeFile(tempFile, readResult.value),
    );
    if (!writeResult.ok) {
      print.error(
        `Failed to write a temp file with the content from path ${initialContentPath}: ${getMessageFromError(writeResult.error)}`,
      );
      return null;
    }

    return tempFile;
  }

  const writeResult = await tryCatchAsync(
    fsDeps.writeFile(tempFile, initialContentStr),
  );
  if (!writeResult.ok) {
    print.error(
      `Failed to write to a temp file. Error: ${getMessageFromError(writeResult.error)}`,
    );
    return null;
  }
  return tempFile;
}

export function executeBat(content: string) {
  content = normalizeNewline(content);
  if (!getState().content.batAvailable) {
    return print.plain(content);
  }

  function fallbackPrint(message: string) {
    print.error(message);
    print.plain(content);
  }
  const baseMessage =
    "Falling back to plain text rendering, an error occurred when spawning `bat`: ";
  const batResult = spawnBat(content);
  if (!batResult.ok) {
    return fallbackPrint(
      baseMessage.concat(getMessageFromError(batResult.error)),
    );
  }
  if (batResult.value.status !== null && batResult.value.status !== 0) {
    return fallbackPrint(
      baseMessage.concat(
        `\`bat\` returned code ${String(batResult.value.status)}`,
      ),
    );
  }
  if (batResult.value.stderr.length !== 0) {
    return fallbackPrint(baseMessage.concat(batResult.value.stderr));
  }
  print.plain(batResult.value.stdout);
}

export function printMailTurn(text: string) {
  if (text === "") return;
  print.info("Mail turn:");
  executeBat(text);
}

export function truncateLines(
  str: string,
  { maxLines, maxChars }: { maxLines: number; maxChars: number },
) {
  const lines = str.split("\n").filter((line) => line.length !== 0);
  const joined = lines.slice(0, maxLines).join("\n").trim();
  const ellipsis = getUnicodeChar("…");

  if (joined.length > maxChars) {
    return joined
      .substring(0, maxChars - 1)
      .trimEnd()
      .concat(ellipsis);
  }

  if (lines.length > maxLines) {
    return joined.concat(ellipsis);
  }

  return joined;
}

export function toolPrint(
  label: string,
  detail: string,
  { maxLines = 4 }: { maxLines?: number } = {},
) {
  const prefixWidth = `⚙ ${label}: `.length;
  const maxChars = Math.max(1, maxLines * 100 - prefixWidth);
  const detailText = truncateLines(detail, { maxLines, maxChars });
  const labelText =
    detailText === ""
      ? `${getUnicodeChar("⚙")} ${bold(label)}`
      : `${getUnicodeChar("⚙")} ${bold(label)}: `;
  const detailSuffix = detailText === "" ? "" : wrapInColor(detailText, "grey");

  print.plain(`${wrapInColor(labelText, "blue")}${detailSuffix}`);
}

export type ToolPrint = typeof toolPrint;

export interface MailLetter {
  senderSessionId: string;
  body: string;
}

const MAIL_LETTER_MAX_LINES = 2;

export type MailPrintRequest =
  | { direction: "sent"; recipientCount: number; letters: MailLetter[] }
  | { direction: "received"; letters: MailLetter[] };

function getReceivedMailClauses(sessionId: string, letters: MailLetter[]) {
  const senderSessionIds = new Set<string>();
  let backgroundProcessCount = 0;
  for (const letter of letters) {
    if (letter.senderSessionId === sessionId) {
      backgroundProcessCount += 1;
    } else {
      senderSessionIds.add(letter.senderSessionId);
    }
  }

  const clauses: string[] = [];
  if (senderSessionIds.size > 0) {
    clauses.push(formatCount("session", "sessions", senderSessionIds.size));
  }
  if (backgroundProcessCount > 0) {
    clauses.push(
      backgroundProcessCount === 1
        ? "a background process"
        : `${String(backgroundProcessCount)} background processes`,
    );
  }
  return clauses;
}

export function mailPrint(request: MailPrintRequest) {
  const sessionId = getState().session.sessionId;
  const header =
    request.direction === "received"
      ? `You got Mail from ${getReceivedMailClauses(sessionId, request.letters).join(" and ")}`
      : `You sent Mail to ${formatCount("session", "sessions", request.recipientCount)}`;
  print.mail(header);

  const text = request.letters
    .map((letter) => {
      const letterText = truncateLines(letter.body, {
        maxLines: MAIL_LETTER_MAX_LINES,
        maxChars: MAIL_LETTER_MAX_LINES * 100,
      });
      if (request.direction === "sent") return letterText;
      return letter.senderSessionId === sessionId
        ? letterText
        : `${letter.senderSessionId}\n${letterText}`;
    })
    .join("\n");

  print.plain(wrapInColor(text, "grey"));
}

export async function wrapToOpenNonBlockingProcess<T>(
  cb: () => Promise<T>,
  { pauseStdin = true }: { pauseStdin?: boolean } = {},
) {
  actions.terminal.setIsNonBlockingProcessOngoing(true);
  stopLoadingState();
  if (pauseStdin) stdin.pause();
  const ret = await cb();
  stdin.resume();
  actions.terminal.setIsNonBlockingProcessOngoing(false);
  const bufferedStdout = getState().terminal.bufferedStdoutWhileEditorOpen;
  if (bufferedStdout.length > 0) {
    processDeps.stdout.write(bufferedStdout);
    actions.terminal.resetBufferedStdoutWhileEditorOpen();
  }
  if (getState().terminal.isInitializing || isApiStreamOngoing()) {
    startLoadingState();
  }
  return ret;
}

export interface SpacingOpts {
  isTyped?: boolean;
}

export function streamingSupportedWithSpacing(
  isTyped: boolean,
  cb: () => void,
) {
  if (isApiStreamOngoing()) {
    cb();
    return;
  }

  if (isTyped) {
    cb();
    printNewline();
    return;
  }

  printNewline();
  cb();
  printNewline();
}

export async function execGitDiff(opts: {
  tempFileBeforePath: string;
  tempFileAfterPath: string;
  includeFilename?: boolean;
}): Promise<{ stdout: string; stderr: string }> {
  const deltaResult = await tryCatchAsync(
    childProcessDeps.exec("delta --version"),
  );
  const isDeltaAvailable = deltaResult.ok;

  const colorFlag = shouldDisableColor() ? "--color=never" : "--color=always";
  const base = `git diff --no-index ${colorFlag} -U3 ${opts.tempFileBeforePath} ${opts.tempFileAfterPath}`;
  const fileStyle = opts.includeFilename === true ? "normal" : "omit";
  const command = isDeltaAvailable
    ? `${base} | delta --paging=never --line-numbers --hunk-header-style=omit --file-style=${fileStyle}`
    : base;
  const result = await tryCatchAsync(
    childProcessDeps.exec(command, { cwd: os.tmpdir() }),
  );
  // exit code 1 for files that differ
  // exec treats exit code 1 as an error

  if (!result.ok) {
    const code = (result.error as { code?: number }).code;
    const isError = (() => {
      if (code === undefined) return true;
      if (isDeltaAvailable) return code > 1;
      return [2, 127, 128].includes(code) || code > 128;
    })();

    if (isError) {
      throw result.error;
    }
  }

  if (result.ok) return result.value;

  const obj: { stdout: string; stderr: string } = { stderr: "", stdout: "" };
  if (
    typeof result.error === "object" &&
    result.error !== null &&
    "stdout" in result.error &&
    typeof result.error.stdout === "string"
  ) {
    obj.stdout = result.error.stdout;
  }

  if (
    typeof result.error === "object" &&
    result.error !== null &&
    "stderr" in result.error &&
    typeof result.error.stderr === "string"
  ) {
    obj.stderr = result.error.stderr;
  }
  return obj;
}

export function spawnBat(input: string) {
  return tryCatch(() =>
    childProcessDeps.spawnSync(
      "bat",
      [...baseBatFlags(), ...markdownBatFlags, "--paging=never", "-"],
      {
        input,
        encoding: "utf8",
      },
    ),
  );
}

export const markdownBatFlags = ["--language", "md", "--italic-text=always"];

export function baseBatFlags() {
  return shouldDisableColor()
    ? ["--style=plain", "--color=never"]
    : ["--style=plain", "--color=always"];
}
