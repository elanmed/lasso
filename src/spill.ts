import { basename, extname, join } from "node:path";
import { z } from "zod";
import { fsDeps } from "./deps.ts";
import { getSpillDir } from "./paths.ts";
import { print } from "./printing.ts";
import {
  getMessageFromError,
  stringify,
  tryCatch,
  tryCatchAsync,
  type Option,
} from "./utils.ts";

export type SpillExtension = "md" | "json" | "txt";

export async function spillText({
  slug,
  extension,
  text,
}: {
  slug: string;
  extension: SpillExtension;
  text: string;
}): Promise<Option<string>> {
  const spillDir = getSpillDir();
  const mkdirResult = await tryCatchAsync(
    fsDeps.mkdir(spillDir, { recursive: true }),
  );
  if (!mkdirResult.ok) {
    return { ok: false, error: mkdirResult.error };
  }

  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, "-");
  const path = join(spillDir, `${safeSlug}-${String(Date.now())}.${extension}`);
  const writeResult = await tryCatchAsync(fsDeps.writeFile(path, text));
  if (!writeResult.ok) {
    return { ok: false, error: writeResult.error };
  }

  return { ok: true, value: path };
}

export type SpillDirection = "head" | "tail";

export const maxToolResultTokens = 10_000;

export function approxTokensToCharLen(tokenCount: number) {
  return 3 * tokenCount;
}

export const maxToolResultChars = approxTokensToCharLen(maxToolResultTokens);

export type BoundTextResult =
  | { truncated: false; text: string }
  | { truncated: true; text: string; windowSummary: string };

function orderedLinesFor({
  lines,
  direction,
}: {
  lines: string[];
  direction: SpillDirection;
}) {
  if (direction === "head") return lines;
  return [...lines].reverse();
}

function addedCharsForLine({
  line,
  lineCount,
}: {
  line: string;
  lineCount: number;
}) {
  if (lineCount === 0) return line.length;
  return line.length + 1;
}

function countFittingLines({
  lines,
  budgetChars,
}: {
  lines: string[];
  budgetChars: number;
}) {
  let lineCount = 0;
  let charCount = 0;
  for (const line of lines) {
    const addedChars = addedCharsForLine({ line, lineCount });
    if (charCount + addedChars > budgetChars) break;
    charCount += addedChars;
    lineCount += 1;
  }
  return lineCount;
}

function windowLinesFor({
  lines,
  lineCount,
  direction,
}: {
  lines: string[];
  lineCount: number;
  direction: SpillDirection;
}) {
  if (direction === "head") return lines.slice(0, lineCount);
  return lines.slice(lines.length - lineCount);
}

function windowSummaryFor({
  lineCount,
  totalLines,
  direction,
}: {
  lineCount: number;
  totalLines: number;
  direction: SpillDirection;
}) {
  if (direction === "head") {
    return `showing lines 1-${String(lineCount)} of ${String(totalLines)}`;
  }
  return `showing lines ${String(totalLines - lineCount + 1)}-${String(totalLines)} of ${String(totalLines)}`;
}

function contentLineFor(lines: string[]) {
  for (const line of lines) {
    if (line.length > 0) return line;
  }
  return "";
}

function partialWindowFor({
  line,
  direction,
  budgetChars,
  textLength,
}: {
  line: string;
  direction: SpillDirection;
  budgetChars: number;
  textLength: number;
}) {
  if (direction === "head") {
    return {
      text: line.slice(0, budgetChars),
      windowSummary: `showing the first ${String(budgetChars)} of ${String(textLength)} characters`,
    };
  }
  return {
    text: line.slice(line.length - budgetChars),
    windowSummary: `showing the last ${String(budgetChars)} of ${String(textLength)} characters`,
  };
}

export function boundText({
  text,
  direction,
  budgetChars,
}: {
  text: string;
  direction: SpillDirection;
  budgetChars: number;
}): BoundTextResult {
  if (text.length <= budgetChars) return { truncated: false, text };

  const lines = text.split("\n");
  const totalLines = lines.length;
  const orderedLines = orderedLinesFor({ lines, direction });
  const lineCount = countFittingLines({ lines: orderedLines, budgetChars });
  const windowText = windowLinesFor({ lines, lineCount, direction }).join("\n");

  if (lineCount > 0 && windowText.length > 0) {
    return {
      truncated: true,
      text: windowText,
      windowSummary: windowSummaryFor({ lineCount, totalLines, direction }),
    };
  }

  return {
    truncated: true,
    ...partialWindowFor({
      line: contentLineFor(orderedLines),
      direction,
      budgetChars,
      textLength: text.length,
    }),
  };
}

function fullOutputNoteFor(spillResult: Option<string>) {
  if (spillResult.ok) {
    return `Full output at ${spillResult.value} — read it with bash.`;
  }
  return `Full output could not be saved: ${getMessageFromError(spillResult.error)}.`;
}

export async function boundAndSpillText({
  slug,
  extension,
  text,
  direction,
  budgetChars,
}: {
  slug: string;
  extension: SpillExtension;
  text: string;
  direction: SpillDirection;
  budgetChars: number;
}): Promise<string> {
  const bounded = boundText({ text, direction, budgetChars });
  if (!bounded.truncated) return bounded.text;

  const spillResult = await spillText({ slug, extension, text });
  const fullOutputNote = fullOutputNoteFor(spillResult);
  return `[Truncated: ${bounded.windowSummary}. ${fullOutputNote}]\n${bounded.text}`;
}

interface ToolBoundSpec {
  direction: SpillDirection;
  extension: SpillExtension;
  jsonFields: string[];
}

const defaultToolBoundSpec: ToolBoundSpec = {
  direction: "head",
  extension: "txt",
  jsonFields: [],
};

const jsonTextSpec: ToolBoundSpec = {
  direction: "head",
  extension: "json",
  jsonFields: [],
};

const toolBoundSpecs: Record<string, ToolBoundSpec> = {
  bash: {
    direction: "tail",
    extension: "txt",
    jsonFields: ["stdout", "stderr"],
  },
  read_process_output: {
    direction: "tail",
    extension: "txt",
    jsonFields: ["stdout", "stderr"],
  },
  web_fetch_html: {
    direction: "head",
    extension: "md",
    jsonFields: [],
  },
  web_fetch_json: jsonTextSpec,
  load_skill: jsonTextSpec,
  mcp_list_resources: jsonTextSpec,
  mcp_read_resource: jsonTextSpec,
  list_sessions: jsonTextSpec,
  list_processes: jsonTextSpec,
  list_subagents: jsonTextSpec,
};

interface BoundContext {
  toolName: string;
  budgetChars: number;
  spec: ToolBoundSpec;
}

const jsonObjectSchema = z.record(z.string(), z.unknown());

const textContentPartSchema = z.looseObject({
  type: z.literal("text"),
  text: z.string(),
});

const toolResultSchema = z.looseObject({
  content: z.unknown(),
  isError: z.unknown().optional(),
});

function specForTool(toolName: string): ToolBoundSpec {
  const spec = toolBoundSpecs[toolName];
  if (spec === undefined) return defaultToolBoundSpec;
  return spec;
}

function boundContextFor({
  toolName,
  budgetChars,
  spec,
  isError,
}: {
  toolName: string;
  budgetChars: number;
  spec: ToolBoundSpec;
  isError: boolean;
}): BoundContext {
  if (isError) {
    return { toolName, budgetChars, spec: { ...spec, direction: "head" } };
  }
  return { toolName, budgetChars, spec };
}

function boundGovernedText({
  context,
  slug,
  text,
}: {
  context: BoundContext;
  slug: string;
  text: string;
}) {
  return boundAndSpillText({
    slug,
    extension: context.spec.extension,
    text,
    direction: context.spec.direction,
    budgetChars: context.budgetChars,
  });
}

async function boundContent({
  context,
  content,
}: {
  context: BoundContext;
  content: string;
}): Promise<string> {
  if (context.spec.jsonFields.length > 0) {
    const boundedJsonContent = await boundJsonContent({ context, content });
    if (boundedJsonContent !== null) return boundedJsonContent;
  }
  return boundGovernedText({ context, slug: context.toolName, text: content });
}

async function boundJsonField({
  context,
  key,
  value,
}: {
  context: BoundContext;
  key: string;
  value: unknown;
}): Promise<unknown> {
  if (!context.spec.jsonFields.includes(key)) return value;
  const textResult = z.string().safeParse(value);
  if (!textResult.success) return value;
  return boundGovernedText({
    context,
    slug: `${context.toolName}-${key}`,
    text: textResult.data,
  });
}

async function boundJsonContent({
  context,
  content,
}: {
  context: BoundContext;
  content: string;
}): Promise<string | null> {
  const parsedResult = tryCatch(() =>
    jsonObjectSchema.parse(JSON.parse(content) as unknown),
  );
  if (!parsedResult.ok) return null;

  const boundedFields: Record<string, unknown> = {};
  let boundedAny = false;
  for (const [key, value] of Object.entries(parsedResult.value)) {
    const boundedValue = await boundJsonField({ context, key, value });
    if (boundedValue !== value) boundedAny = true;
    boundedFields[key] = boundedValue;
  }
  if (!boundedAny) return content;
  return stringify(boundedFields, { space: 0 });
}

async function boundContentPart({
  context,
  index,
  part,
}: {
  context: BoundContext;
  index: number;
  part: unknown;
}): Promise<unknown> {
  const partResult = textContentPartSchema.safeParse(part);
  if (!partResult.success) return part;
  const boundedText = await boundGovernedText({
    context,
    slug: `${context.toolName}-${String(index)}`,
    text: partResult.data.text,
  });
  if (boundedText === partResult.data.text) return part;
  return { ...partResult.data, text: boundedText };
}

async function boundContentParts({
  context,
  parts,
}: {
  context: BoundContext;
  parts: unknown[];
}): Promise<unknown[] | null> {
  const boundedParts: unknown[] = [];
  let boundedAny = false;
  for (const [index, part] of parts.entries()) {
    const boundedPart = await boundContentPart({ context, index, part });
    if (boundedPart !== part) boundedAny = true;
    boundedParts.push(boundedPart);
  }
  if (!boundedAny) return null;
  return boundedParts;
}

export async function boundToolResult({
  toolName,
  result,
  budgetChars,
}: {
  toolName: string;
  result: unknown;
  budgetChars: number;
}): Promise<unknown> {
  const spec = specForTool(toolName);
  const stringResult = z.string().safeParse(result);
  if (stringResult.success) {
    return boundGovernedText({
      context: { toolName, budgetChars, spec },
      slug: toolName,
      text: stringResult.data,
    });
  }

  const toolResult = toolResultSchema.safeParse(result);
  if (!toolResult.success) return result;

  const context = boundContextFor({
    toolName,
    budgetChars,
    spec,
    isError: toolResult.data.isError === true,
  });

  const stringContent = z.string().safeParse(toolResult.data.content);
  if (stringContent.success) {
    const boundedContent = await boundContent({
      context,
      content: stringContent.data,
    });
    if (boundedContent === stringContent.data) return result;
    return { ...toolResult.data, content: boundedContent };
  }

  const arrayContent = z.array(z.unknown()).safeParse(toolResult.data.content);
  if (arrayContent.success) {
    const boundedParts = await boundContentParts({
      context,
      parts: arrayContent.data,
    });
    if (boundedParts === null) return result;
    return { ...toolResult.data, content: boundedParts };
  }

  return result;
}

interface SpillFileInfo {
  absolutePath: string;
  timestampMs: number;
}

export async function deleteExpiredSpillFiles() {
  const spillDir = getSpillDir();
  const spillDirExistsResult = tryCatch(() => fsDeps.existsSync(spillDir));
  if (!spillDirExistsResult.ok) {
    print.error(
      `Failed to check if ${spillDir} exists. Error: ${getMessageFromError(spillDirExistsResult.error)}`,
    );
    return;
  }
  if (!spillDirExistsResult.value) return;

  const readdirResult = await tryCatchAsync(fsDeps.readdir(spillDir));
  if (!readdirResult.ok) {
    print.error(
      `Failed to read ${spillDir}. Error: ${getMessageFromError(readdirResult.error)}`,
    );
    return;
  }

  const spillFiles: SpillFileInfo[] = [];
  for (const name of readdirResult.value) {
    const fullPath = join(spillDir, name);
    const statResult = await tryCatchAsync(fsDeps.stat(fullPath));
    if (!statResult.ok) continue;
    if (!statResult.value.isFile()) continue;

    const fileName = basename(name, extname(name));
    const lastPart = fileName.split("-").at(-1);
    if (lastPart === undefined) continue;

    const timestampMs = Number(lastPart);
    if (Number.isNaN(timestampMs)) continue;

    spillFiles.push({ absolutePath: fullPath, timestampMs });
  }

  for (const { absolutePath, timestampMs } of spillFiles) {
    const oneDay = 1_000 * 60 * 60 * 24;
    if (timestampMs + oneDay < Date.now()) {
      await tryCatchAsync(fsDeps.unlink(absolutePath));
    }
  }
}
