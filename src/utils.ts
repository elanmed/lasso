import crypto from "node:crypto";
import { dirname, isAbsolute } from "node:path";
import * as YAML from "yaml";
import { processDeps, fsDeps, execaDeps } from "./deps.ts";
import { assertAtRuntime } from "./asserts.ts";

interface OptionSuccess<T> {
  ok: true;
  value: T;
}
interface OptionError {
  ok: false;
  error: unknown;
}
export type Option<T> = OptionSuccess<T> | OptionError;

function isMediaPart(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value.type === "image" ||
      value.type === "file" ||
      value.type === "image-data" ||
      value.type === "file-data")
  );
}

function isReasoningPart(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value.type === "reasoning" || value.type === "reasoning-file")
  );
}

export function removeMediaReplacer(_key: string, value: unknown) {
  if (isReasoningPart(value)) {
    return "[reasoning omitted]";
  } else if (isMediaPart(value)) {
    return "[media omitted]";
  }
  return value;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function getTimeoutError(signal: AbortSignal | undefined): Error | null {
  if (signal?.aborted !== true) return null;
  const reason: unknown = signal.reason;
  if (reason instanceof Error && reason.name === "TimeoutError") return reason;
  return null;
}

export function isReadlineClosedError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error as NodeJS.ErrnoException).code === "ERR_USE_AFTER_CLOSE"
  );
}

function maybeForceSingleLine(str: string, forceSingleLine: boolean) {
  if (forceSingleLine) {
    return str.replaceAll("\n", " ");
  }
  return str;
}

interface StringifyOptions {
  replacer?: (key: string, value: unknown) => unknown;
  space: number;
}

function tryStringify(val: unknown, options: StringifyOptions) {
  return tryCatch(() => JSON.stringify(val, options.replacer, options.space));
}

export function getMessageFromError(
  error: unknown,
  { forceSingleLine = true }: { forceSingleLine?: boolean } = {},
) {
  if (typeof error === "string") {
    return maybeForceSingleLine(error, forceSingleLine);
  }
  if (error instanceof Error) {
    return maybeForceSingleLine(error.message, forceSingleLine);
  }
  const stringifyResult = tryStringify(error, { space: 0 });
  if (stringifyResult.ok) {
    const stringified = stringifyResult.value as string | undefined;
    return maybeForceSingleLine(stringified ?? String(error), forceSingleLine);
  }
  return maybeForceSingleLine(String(error), forceSingleLine);
}

export async function writeDebugLog(
  enabled: boolean,
  path: string,
  content: string,
) {
  if (!enabled) return;
  if (path.length === 0) return;
  if (!fsDeps.existsSync(dirname(path))) {
    const mkdirResult = await tryCatchAsync(
      fsDeps.mkdir(dirname(path), { recursive: true }),
    );
    if (!mkdirResult.ok) return;
  }

  await tryCatchAsync(
    fsDeps.appendFile(
      path,
      `${new Date(Date.now()).toISOString()} :: ${content}\n`,
    ),
  );
}

export function tryCatch<T>(cb: () => T): Option<T> {
  try {
    const result = cb();
    return { ok: true, value: result };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export async function tryCatchAsync<T>(
  promise: Promise<T>,
): Promise<Option<T>> {
  try {
    const result = await promise;
    return { ok: true, value: result };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export function normalizeNewline(
  content: string,
  { count = 1 }: { count?: number } = {},
): string {
  return content.trimEnd().concat("\n".repeat(count));
}

export function markdownFence(lang: string, content: string) {
  return `\`\`\`${lang}\n${content}\n\`\`\``;
}

export function formatCount(singular: string, plural: string, count: number) {
  return `${String(count)} ${count === 1 ? singular : plural}`;
}

export function getShortId(): string {
  return crypto.randomBytes(9).toString("base64url");
}

export function shellQuote(str: string) {
  const quote = "'";
  const escapedQuote = "'\\''";
  return quote + str.replaceAll(quote, escapedQuote) + quote;
}

export function isShellSafePath(str: string) {
  // ^: start of string
  // \w: letters, digits, underscore
  // /: path separator
  // .: extension dot
  // -: dash
  // +: one or more of those
  // $: end of string
  return /^[\w./-]+$/.test(str);
}

export function stringify(
  val: unknown,
  options: StringifyOptions = { space: 0 },
) {
  const stringifyResult = tryStringify(val, options);
  if (stringifyResult.ok) {
    const stringified = stringifyResult.value as string | undefined;
    return stringified ?? "";
  }
  return getMessageFromError(stringifyResult.error);
}

export function stringifyFencedBlocks(
  record: Record<string, unknown>,
  headingLevel: number,
) {
  const headingPrefix = "#".repeat(headingLevel);
  return Object.keys(record)
    .toSorted()
    .map(
      (key) =>
        `${headingPrefix} ${key}\n${markdownFence("json", stringify(record[key], { space: 2 }))}`,
    )
    .join("\n\n");
}

export function isExisty<T>(val: T): val is NonNullable<T> {
  return val !== undefined && val !== null;
}

export function isNullish(val: unknown): val is null | undefined {
  return val === undefined || val === null;
}

export function createQueue() {
  let queue: Promise<void> = Promise.resolve();

  function enqueue(fn: () => Promise<void>): Promise<void> {
    queue = queue.then(fn, fn);
    return queue;
  }

  function flush(): Promise<void> {
    return queue;
  }

  return { enqueue, flush };
}

export function getMaxColLength() {
  return Math.max(processDeps.stdout.getColumns() ?? 80, 1);
}

export function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(() => {
      resolve();
    }, ms);
  });
}

export function shouldDisableColor() {
  return (
    processDeps.env.get("NO_COLOR") !== undefined || !processDeps.stdout.isTTY()
  );
}

export function decimalToPercent(
  decimal: number,
  { precision = 2 }: { precision?: number } = {},
) {
  return `${String(Number((decimal * 100).toFixed(precision)))}%`;
}

function nonNegativeDiff<T extends number | bigint>(
  startTime: T,
  endTime: T,
): T {
  const zero = typeof startTime === "bigint" ? 0n : 0;
  return (endTime > startTime ? endTime - startTime : zero) as T;
}

export function getDurationColor(startTime: bigint, endTime: bigint): Color {
  const diffNs = nonNegativeDiff(startTime, endTime);
  if (diffNs < 500_000_000n) return "green";
  if (diffNs < 1_000_000_000n) return "yellow";
  return "red";
}

export function getPrettyDuration(
  startTime: bigint,
  endTime: bigint,
  { includeMicroseconds = false }: { includeMicroseconds?: boolean } = {},
) {
  const diffNs = nonNegativeDiff(startTime, endTime);
  const ms = Number((diffNs % 1_000_000_000n) / 1_000_000n);
  const us = Number((diffNs % 1_000_000n) / 1_000n);
  const sec = Number((diffNs / 1_000_000_000n) % 60n);
  const min = Number(diffNs / 60_000_000_000n);

  const prettyMs = includeMicroseconds
    ? `${String(ms)}.${String(us)}ms`
    : `${String(ms)}ms`;

  const prettyMin = (() => {
    if (min > 0) {
      return `${String(min)}m `;
    }

    return "";
  })();

  const prettySec = (() => {
    if (sec > 0 || min > 0) {
      return `${String(sec)}s `;
    }

    return "";
  })();

  return `${prettyMin}${prettySec}${prettyMs}`;
}

export function getTimeAgo(timestamp: number, now: number) {
  const seconds = Math.floor((now - timestamp) / 1_000);
  if (seconds < 60) {
    return `${String(seconds)} ${seconds === 1 ? "second" : "seconds"} ago`;
  }

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${String(minutes)} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${String(hours)} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  const days = Math.floor(hours / 24);
  return `${String(days)} ${days === 1 ? "day" : "days"} ago`;
}

export function getPrettyDate(timestamp: number) {
  return new Date(timestamp).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

const COLORS = {
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  purple: "\x1b[35m",
  white: "\x1b[37m",
  grey: "\x1b[90m",
} as const;

export type Color = keyof typeof COLORS | "none";

export function bold(text: string) {
  if (shouldDisableColor()) return text;
  return `\x1b[1m${text}\x1b[22m`;
}

export function wrapInColor(text: string, color: Color) {
  const reset = "\x1b[0m";
  if (color === "none") return text;
  return `${COLORS[color]}${text}${reset}`;
}

export function parseFrontMatter(content: string) {
  if (!content.startsWith("---\n")) return null;

  // start search on the char after the ---\n
  const closeIndex = content.indexOf("\n---", 4);
  if (closeIndex === -1) return null;

  // start slice on the char after the ---\n
  const yamlStr = content.slice(4, closeIndex);
  if (yamlStr === "") return null;
  const parseResult = tryCatch(() => YAML.parse(yamlStr) as unknown);
  if (!parseResult.ok) return null;

  // start slice on the char after the \n---
  const body = content.slice(closeIndex + 5);
  return { data: parseResult.value, body };
}

export function getPrettyMoney(money: number) {
  return money.toLocaleString("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
}

export async function gitGlobWithFallback(regex: string) {
  if (isAbsolute(regex)) return await tryCatchAsync(fsDeps.glob(regex));

  const gitResult = await tryCatchAsync(
    execaDeps.execa("git", ["rev-parse", "--is-inside-work-tree"]),
  );
  if (!gitResult.ok || gitResult.value.stdout.trim() !== "true") {
    return await tryCatchAsync(fsDeps.glob(regex));
  }
  return await tryCatchAsync(fsDeps.gitLsFiles(regex));
}

const asciiReplacements: Record<string, string> = {
  "⚙": "*",
  "┊": "|",
  "…": "~",
  "━": "=",
  "▲": "!",
  "‼": "!",
  "⚗": ">",
  "⚑": "@",
  "→": ">",
  "←": "<",
};

export function getUnicodeChar(char: string, asciiOnly: boolean) {
  const replacement = asciiReplacements[char];
  assertAtRuntime(replacement !== undefined);
  if (asciiOnly) return replacement;
  return char;
}
