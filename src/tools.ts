import os from "node:os";
import { basename, extname, join } from "node:path";
import TurndownService from "turndown";
import { type FilePart, type Tool, type ToolExecutionOptions } from "ai";
import { z } from "zod";
import { ConfigSchema } from "./schemas.ts";
import { execaDeps, fsDeps } from "./deps.ts";
import { actions, getState, type MCPToolSet } from "./state.ts";
import { getWebpagesDir } from "./paths.ts";
import {
  getMessageFromError,
  getTimeoutError,
  isAbortError,
  tryCatch,
  tryCatchAsync,
  stringify,
  normalizeNewline,
} from "./utils.ts";
import { getParentSessionId, listSessions } from "./sessions.ts";
import { formatProcessExitBody, reportProcessExit, sendMail } from "./mail.ts";
import { launchSubagent, listSubagents } from "./subagents.ts";
import {
  listProcesses,
  readProcessOutput,
  runInBackground,
  stopProcess,
} from "./supervisor.ts";
import {
  createFencePrint,
  print,
  printNewline,
  toolPrint,
  mailPrint,
  createTempFile,
  execGitDiff,
} from "./printing.ts";

const fencePrint = createFencePrint({ sessionInfoSegments: [] });

export type ToolCallDiffer = ReturnType<typeof createToolCallDiffer>;

export interface ToolCall {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

export interface ToolCallContext {
  toolCallDiffer: ToolCallDiffer;
}

export interface ToolOutput {
  toolPrint: (label: string, detail: string) => void;
  printDoing: (text: string) => void;
}

const userAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export interface ToolResult {
  content: string;
  isError: boolean;
}

export type BashToolInput =
  | {
      fileSystemAccessType: "read";
      command: string;
    }
  | {
      fileSystemAccessType: "create-update-delete";
      filePaths: string[];
      command: string;
    };

export const bashToolInputSchema = z
  .object({
    fileSystemAccessType: z
      .enum(["read", "create-update-delete"])
      .describe(
        "Use read for commands that only read project files. Use create-update-delete when the command creates, updates, or deletes a project file.",
      ),
    filePaths: z
      .array(z.string())
      .min(1)
      .optional()
      .describe(
        "List of affected project file paths; each must point to a file, not a directory. Required when fileSystemAccessType is create-update-delete. Temporary scratch files used only as intermediates should not be listed.",
      ),
    command: z.string().describe("The bash command to run"),
  })
  .describe(
    "Run a bash command. The bash command is printed to the user; you must include newlines so that it is readable. Commands writing only to temporary files count as read; otherwise specify the target file path and use create-update-delete.",
  )
  .refine(
    (input): input is BashToolInput => {
      if (input.fileSystemAccessType === "create-update-delete") {
        return input.filePaths !== undefined;
      } else {
        return true;
      }
    },
    {
      message:
        "filePaths is required when fileSystemAccessType is create-update-delete",
    },
  );

export async function executeBashTool(
  { command: bashCommand }: BashToolInput,
  signal?: AbortSignal,
): Promise<ToolResult> {
  if (signal?.aborted === true) {
    const timeoutError = getTimeoutError(signal);
    if (timeoutError !== null) {
      return { content: getMessageFromError(timeoutError), isError: true };
    }
    throw new DOMException("This operation was aborted", "AbortError");
  }

  const bashResult = await execaDeps.execa(bashCommand, {
    shell: "/bin/bash",
    encoding: "buffer",
    maxBuffer: 1024 * 1024,
    stdin: "ignore",
    killDescendants: true,
    reject: false,
    ...(signal === undefined ? undefined : { cancelSignal: signal }),
  });

  if (bashResult.failed) {
    if (bashResult.isCanceled) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { content: getMessageFromError(timeoutError), isError: true };
      }
      throw bashResult as Error;
    }
    if (bashResult.isMaxBuffer) {
      return { content: "stdout maxBuffer length exceeded", isError: true };
    }
    return { content: getMessageFromError(bashResult), isError: true };
  }

  return {
    content: stringify(
      {
        stdout: Buffer.from(bashResult.stdout).toString("utf8"),
        stderr: Buffer.from(bashResult.stderr).toString("utf8"),
      },
      { space: 0 },
    ),
    isError: false,
  };
}

export const webFetchToolSchema = z.object({
  href: z.string().describe("The URL of the web page or JSON API to fetch"),
});

export type WebFetchTool = z.infer<typeof webFetchToolSchema>;

export const timeoutSettings = {
  tools: {
    bashMs: 3 * 60_000,
    web_fetch_htmlMs: 30_000,
    web_fetch_jsonMs: 30_000,
    load_skillMs: 30_000,
    read_imageMs: 30_000,
    mcp_list_resourcesMs: 30_000,
    mcp_read_resourceMs: 30_000,
  },
};

type WebFetchHtmlResult = ToolResult & {
  filePath?: string;
  type?: "inline-markdown" | "file-path";
};

export async function executeWebFetchHtmlTool(
  { href }: WebFetchTool,
  signal: AbortSignal | undefined,
  output: ToolOutput,
): Promise<WebFetchHtmlResult> {
  if (!URL.canParse(href)) {
    return {
      isError: true,
      content: `Cannot parse href ${href} as a URL`,
    };
  }

  const headers = new Headers();
  headers.append("User-Agent", userAgent);
  headers.append("Accept", "text/html");

  const requestOptions: RequestInit = { headers };
  if (signal !== undefined) requestOptions.signal = signal;

  const fetchResult = await tryCatchAsync(fetch(href, requestOptions));

  if (!fetchResult.ok) {
    if (isAbortError(fetchResult.error)) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { isError: true, content: getMessageFromError(timeoutError) };
      }
      throw fetchResult.error;
    }
    return {
      isError: true,
      content: getMessageFromError(fetchResult.error),
    };
  }

  const response = fetchResult.value;
  if (!response.ok) {
    output.toolPrint(`HTTP ${String(response.status)}`, href);
    return {
      isError: true,
      content: `HTTP ${String(response.status)}: ${response.statusText} when fetching ${href}`,
    };
  }

  const textResult = await tryCatchAsync(response.text());
  if (!textResult.ok) {
    if (isAbortError(textResult.error)) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { isError: true, content: getMessageFromError(timeoutError) };
      }
      throw textResult.error;
    }
    return {
      isError: true,
      content: getMessageFromError(textResult.error),
    };
  }
  const htmlStr = textResult.value;

  const turndownService = new TurndownService({ hr: "---" });
  turndownService.remove([
    "script",
    "style",
    "nav",
    "footer",
    "svg",
    "iframe",
    "noscript",
    "template",
    "canvas",
    "video",
    "audio",
    "object",
    "embed",
    "dialog",
    "form",
    "button",
    "input",
    "select",
    "textarea",
    "aside",
    "img",
    "picture",
  ]);
  const markdown = turndownService.turndown(htmlStr);

  const maxTokensForInlineFetch = 10_000;
  const markdownTokensApprox = Math.floor(markdown.length / 3);
  if (markdownTokensApprox <= maxTokensForInlineFetch) {
    return {
      content: markdown,
      isError: false,
      type: "inline-markdown",
    };
  }

  const url = new URL(href);
  const slug = `${url.host}${url.pathname}`.replace(/[^a-zA-Z0-9]/g, "-");
  const fileName = `${slug}-${String(Date.now())}.md`;
  const filePath = join(getWebpagesDir(), fileName);
  const mkdirResult = await tryCatchAsync(
    fsDeps.mkdir(getWebpagesDir(), { recursive: true }),
  );
  if (!mkdirResult.ok) {
    return {
      isError: true,
      content: `Error while creating the local webpages directory. Error: ${getMessageFromError(mkdirResult.error)}`,
    };
  }
  const writeResult = await tryCatchAsync(fsDeps.writeFile(filePath, markdown));
  if (!writeResult.ok) {
    return {
      isError: true,
      content: `Error while writing the markdown to a local file. Error: ${getMessageFromError(writeResult.error)}`,
    };
  }

  output.toolPrint(
    "web_fetch_html",
    `Webpage markdown written to ${filePath} because it exceeded ${maxTokensForInlineFetch.toLocaleString()} tokens`,
  );
  return {
    content: `The page contains approximately ${markdownTokensApprox.toLocaleString()} tokens. Its Markdown has been saved to \`${filePath}\` rather than included in this response. Use the \`bash\` tool to search the file or read selected lines.`,
    filePath,
    isError: false,
    type: "file-path",
  };
}

export async function executeWebFetchJsonTool(
  { href }: WebFetchTool,
  signal: AbortSignal | undefined,
  output: ToolOutput,
): Promise<ToolResult> {
  if (!URL.canParse(href)) {
    return {
      isError: true,
      content: `Cannot parse href ${href} as a URL`,
    };
  }

  const headers = new Headers();
  headers.append("User-Agent", userAgent);
  headers.append("Accept", "application/json");

  const requestOptions: RequestInit = { headers };
  if (signal !== undefined) requestOptions.signal = signal;

  const fetchResult = await tryCatchAsync(fetch(href, requestOptions));

  if (!fetchResult.ok) {
    if (isAbortError(fetchResult.error)) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { isError: true, content: getMessageFromError(timeoutError) };
      }
      throw fetchResult.error;
    }
    return {
      content: getMessageFromError(fetchResult.error),
      isError: true,
    };
  }

  const response = fetchResult.value;
  if (!response.ok) {
    output.toolPrint(`HTTP ${String(response.status)}`, href);
    return {
      isError: true,
      content: `HTTP ${String(response.status)}: ${response.statusText} when fetching ${href}`,
    };
  }

  const jsonResult = await tryCatchAsync(response.json());
  if (!jsonResult.ok) {
    if (isAbortError(jsonResult.error)) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { isError: true, content: getMessageFromError(timeoutError) };
      }
      throw jsonResult.error;
    }
    return {
      content: getMessageFromError(jsonResult.error),
      isError: true,
    };
  }
  const json = jsonResult.value;
  return {
    content: stringify(json, { space: 2 }),
    isError: false,
  };
}

export const loadSkillToolSchema = z.object({
  name: z.string().describe("The name of the skill to load"),
});

export type LoadSkillTool = z.infer<typeof loadSkillToolSchema>;

export function loadSkillTool({ name }: LoadSkillTool): ToolResult {
  const foundSkill = getState().content.skills.find(
    (skill) => skill.name === name,
  );
  if (foundSkill === undefined) {
    return {
      isError: true,
      content: `Could not find a skill with name: ${name}`,
    };
  }

  return {
    content: stringify(foundSkill, { space: 2 }),
    isError: false,
  };
}

const mediaTypeByExtension: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

export const readImageSchema = z.object({ filePath: z.string() });

export type ReadImageTool = z.infer<typeof readImageSchema>;

export const mcpListResourcesSchema = z.object({
  server: z
    .string()
    .describe("The name of the mcp server to list resources from"),
  cursor: z
    .string()
    .optional()
    .describe("The cursor from a previous list to continue paging"),
});

export type McpListResourcesTool = z.infer<typeof mcpListResourcesSchema>;

export async function executeMcpListResourcesTool({
  server,
  cursor,
}: McpListResourcesTool): Promise<ToolResult> {
  const client = getState().mcp.clients[server];
  if (client === undefined) {
    return {
      isError: true,
      content: `Unknown mcp server: ${server}`,
    };
  }
  const listResult = await tryCatchAsync(
    client.listResources(cursor === undefined ? {} : { params: { cursor } }),
  );
  if (!listResult.ok) {
    return {
      isError: true,
      content: getMessageFromError(listResult.error),
    };
  }
  return {
    isError: false,
    content: stringify(
      {
        resources: listResult.value.resources,
        nextCursor: listResult.value.nextCursor ?? null,
      },
      { space: 2 },
    ),
  };
}

export const mcpReadResourceSchema = z.object({
  server: z
    .string()
    .describe("The name of the mcp server to read the resource from"),
  uri: z.string().describe("The uri of the resource to read"),
});

export type McpReadResourceTool = z.infer<typeof mcpReadResourceSchema>;

export async function executeMcpReadResourceTool({
  server,
  uri,
}: McpReadResourceTool): Promise<ToolResult> {
  const client = getState().mcp.clients[server];
  if (client === undefined) {
    return {
      isError: true,
      content: `Unknown mcp server: ${server}`,
    };
  }
  const readResult = await tryCatchAsync(client.readResource({ uri }));
  if (!readResult.ok) {
    return {
      isError: true,
      content: getMessageFromError(readResult.error),
    };
  }
  return {
    isError: false,
    content: stringify(
      readResult.value.contents.map((entry) => ({
        uri: entry.uri,
        mimeType: entry.mimeType ?? null,
        text: entry.text ?? null,
        blob: entry.blob ?? null,
      })),
      { space: 2 },
    ),
  };
}

export type ReadImageResult =
  | { isError: true; content: string }
  | { isError: false; base64Data: string; mediaType: string };

export async function executeReadImageTool(
  { filePath }: ReadImageTool,
  signal?: AbortSignal,
): Promise<ReadImageResult> {
  const readFileResult = await tryCatchAsync(
    fsDeps.readFile(filePath, { signal }),
  );
  if (!readFileResult.ok) {
    if (isAbortError(readFileResult.error)) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { isError: true, content: getMessageFromError(timeoutError) };
      }
      throw readFileResult.error;
    }

    return {
      isError: true,
      content: getMessageFromError(readFileResult.error),
    };
  }
  const mediaType = mediaTypeByExtension[extname(filePath).toLowerCase()];
  if (mediaType === undefined) {
    return {
      isError: true,
      content: `Unsupported image file type: ${extname(filePath)}`,
    };
  }
  return {
    isError: false,
    base64Data: readFileResult.value.toString("base64"),
    mediaType,
  };
}

const subagentModelSchema = z
  .string()
  .min(1)
  .describe("The model the subagent runs on")
  .superRefine((value, ctx) => {
    if (!getState().config.subagentModels.includes(value)) {
      ctx.addIssue({
        code: "custom",
        message: `Invalid model: ${value}`,
      });
    }
  });

export const SubagentConfigSchema = ConfigSchema.pick({
  model: true,
  sdkProvider: true,
  baseURL: true,
  apiKeyEnv: true,
  gateway: true,
  reasoning: true,
  mcps: true,
  contextWindowPerModel: true,
  pricingPerModel: true,
  skillGlobs: true,
  spendTracking: true,
}).extend({ model: subagentModelSchema });

export type SubagentConfig = z.infer<typeof SubagentConfigSchema>;

export const launchSubagentToolSchema = z.strictObject({
  prompt: z.string().describe("The task for the subagent"),
  config: SubagentConfigSchema.describe(
    "Config values the subagent runs with, each forwarded as a flag; only the variable holding the API key is named here, never the key itself",
  ),
  readOnly: z
    .boolean()
    .optional()
    .describe(
      "Whether the subagent may only investigate, without any write tools",
    ),
});

export function isToolCallDiffSafePath(path: string) {
  return !path.startsWith(os.tmpdir());
}

export function createToolCallDiffer() {
  type ToolCallId = string;
  type FilePath = string;
  type TempFilePath = string;
  const toolCallIdsMap = new Map<ToolCallId, Map<FilePath, TempFilePath>>();

  async function setTempFiles(toolCallId: string, paths: string[]) {
    const filePathToTempFileBefore = new Map<FilePath, TempFilePath>();

    const pathsToSnapshot = Array.from(new Set(paths)).filter(
      isToolCallDiffSafePath,
    );
    const promises = pathsToSnapshot.map(async (path) => {
      const tempFile = await createTempFile({ initialContentPath: path });
      if (tempFile === null) return;
      filePathToTempFileBefore.set(path, tempFile);
    });
    await Promise.all(promises);

    if (filePathToTempFileBefore.size > 0) {
      toolCallIdsMap.set(toolCallId, filePathToTempFileBefore);
    }
  }

  async function diffAndCleanup(toolCallId: string, paths: string[]) {
    const tempFilesBefore = toolCallIdsMap.get(toolCallId);
    if (tempFilesBefore === undefined) return;
    const pathsToDiff = Array.from(new Set(paths)).filter(
      isToolCallDiffSafePath,
    );

    const promises = pathsToDiff.map(async (path) => {
      const tempFileAfterPath = await createTempFile({
        initialContentPath: path,
      });
      if (tempFileAfterPath === null) return;

      const tempFileBeforePath = tempFilesBefore.get(path);
      if (tempFileBeforePath === undefined) {
        await tryCatchAsync(fsDeps.unlink(tempFileAfterPath));
        return;
      }

      const diffResult = await tryCatchAsync(
        execGitDiff({
          tempFileBeforePath,
          tempFileAfterPath,
        }),
      );

      if (!diffResult.ok) {
        print.error(
          `An error occurred when getting the diff for ${path}: ${getMessageFromError(diffResult.error)}`,
        );
        await tryCatchAsync(fsDeps.unlink(tempFileAfterPath));
        return;
      }

      if (diffResult.value.stdout.length > 0) {
        actions.conversation.appendToolEditDiff({
          fileName: path,
          diffStdout: diffResult.value.stdout,
        });

        if (!getState().config.suppressToolEditDiffs) {
          printNewline();
          fencePrint(`File change: ${path}`);
          print.plain(normalizeNewline(diffResult.value.stdout));
          printNewline();
        }
      }

      await tryCatchAsync(fsDeps.unlink(tempFileAfterPath));
    });
    await Promise.all(promises);
    await cleanupToolCallIdTempFiles(toolCallId);
  }

  async function cleanupToolCallIdTempFiles(toolCallId: string) {
    const tempFiles = toolCallIdsMap.get(toolCallId);
    if (tempFiles === undefined) return;

    const promises = tempFiles
      .values()
      .map((tempFile) => tryCatchAsync(fsDeps.unlink(tempFile)));
    await Promise.all(promises);
    toolCallIdsMap.delete(toolCallId);
  }

  async function cleanupAllTempFiles() {
    const promises = toolCallIdsMap
      .values()
      .flatMap((tempFiles) =>
        tempFiles
          .values()
          .map((tempFile) => tryCatchAsync(fsDeps.unlink(tempFile))),
      );
    await Promise.all(promises);
    toolCallIdsMap.clear();
  }

  return {
    toolCallIdsMap,
    setTempFiles,
    diffAndCleanup,
    cleanupToolCallIdTempFiles,
    cleanupAllTempFiles,
  };
}

export const sendMailToolSchema = z.object({
  recipients: z
    .array(z.string())
    .min(1)
    .describe("The session ids to send the message to"),
  body: z.string().describe("The mail text"),
});

type SendMailTool = z.infer<typeof sendMailToolSchema>;

export const runInBackgroundToolSchema = z.object({
  command: z.string().describe("The bash command to run"),
});

type RunInBackgroundTool = z.infer<typeof runInBackgroundToolSchema>;

export const processPidToolSchema = z.object({
  pid: z
    .number()
    .int()
    .positive()
    .describe("The pid from a run_in_background or launch_subagent result"),
});

type ProcessPidTool = z.infer<typeof processPidToolSchema>;

type LaunchSubagentTool = z.infer<typeof launchSubagentToolSchema>;

function stopSupervisedProcess(pid: number): ToolResult {
  const output = readProcessOutput(pid);
  if (output === null) {
    return { content: `No process with pid ${String(pid)}`, isError: true };
  }
  if (!output.isRunning) {
    return {
      content: `Process ${String(pid)} is not running`,
      isError: true,
    };
  }
  stopProcess(pid);
  return { content: `Stopped process ${String(pid)}`, isError: false };
}

interface HarnessToolsContext {
  output: ToolOutput;
}

function createHarnessTools({ output }: HarnessToolsContext) {
  return {
    web_fetch_html: {
      description:
        "Fetch a web page by URL and return its readable content, parsed to extract the main article.",
      inputSchema: webFetchToolSchema,
      execute: (args: WebFetchTool, opts: ToolExecutionOptions<unknown>) =>
        executeWebFetchHtmlTool(args, opts.abortSignal, output),
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, webFetchToolSchema.parse(input).href);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    web_fetch_json: {
      description:
        "Fetch a JSON API endpoint by URL and return the parsed JSON response.",
      inputSchema: webFetchToolSchema,
      execute: (args: WebFetchTool, opts: ToolExecutionOptions<unknown>) =>
        executeWebFetchJsonTool(args, opts.abortSignal, output),
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, webFetchToolSchema.parse(input).href);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    load_skill: {
      description: "Load a skill to get specialized instructions",
      inputSchema: loadSkillToolSchema,
      execute: (args: LoadSkillTool) => loadSkillTool(args),
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, loadSkillToolSchema.parse(input).name);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    bash: {
      description: "Execute a bash command and return its output.",
      inputSchema: bashToolInputSchema,
      execute: (args: BashToolInput, opts: ToolExecutionOptions<unknown>) => {
        if (
          getState().terminal.isReadOnly &&
          args.fileSystemAccessType === "create-update-delete"
        ) {
          return {
            content: "bash only runs read commands in read-only mode",
            isError: true,
          };
        }
        return executeBashTool(args, opts.abortSignal);
      },
      presentCall: async (
        { toolCallId, toolName, input }: ToolCall,
        { toolCallDiffer }: ToolCallContext,
      ) => {
        const parsedInput = bashToolInputSchema.parse(input);
        toolPrint(toolName, parsedInput.command);
        if (parsedInput.fileSystemAccessType === "create-update-delete") {
          await toolCallDiffer.setTempFiles(toolCallId, parsedInput.filePaths);
        }
      },
      settleCall: async (
        { toolCallId, input, succeeded }: ToolCall & { succeeded: boolean },
        { toolCallDiffer }: ToolCallContext,
      ) => {
        const parsedInput = bashToolInputSchema.parse(input);
        if (parsedInput.fileSystemAccessType !== "create-update-delete") return;

        if (!succeeded) {
          await toolCallDiffer.cleanupToolCallIdTempFiles(toolCallId);
          return;
        }

        await toolCallDiffer.diffAndCleanup(toolCallId, parsedInput.filePaths);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    read_image: {
      description: "Read an image file from disk so you can look at it",
      inputSchema: readImageSchema,
      execute: (args: ReadImageTool, opts: ToolExecutionOptions<unknown>) =>
        executeReadImageTool(args, opts.abortSignal),
      toModelOutput: ({ output: toolResult }: { output: ReadImageResult }) => {
        if (toolResult.isError) {
          return { type: "text" as const, value: toolResult.content };
        }

        const filePart = {
          type: "file",
          data: { type: "data", data: toolResult.base64Data },
          mediaType: toolResult.mediaType,
        } satisfies FilePart;

        return {
          type: "content" as const,
          value: [filePart],
        };
      },
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, readImageSchema.parse(input).filePath);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    mcp_list_resources: {
      description: "List the resources of an mcp server",
      inputSchema: mcpListResourcesSchema,
      execute: (args: McpListResourcesTool) =>
        executeMcpListResourcesTool(args),
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, mcpListResourcesSchema.parse(input).server);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    mcp_read_resource: {
      description: "Read a resource from an mcp server",
      inputSchema: mcpReadResourceSchema,
      execute: (args: McpReadResourceTool) => executeMcpReadResourceTool(args),
      presentCall: ({ toolName, input }: ToolCall) => {
        const parsedInput = mcpReadResourceSchema.parse(input);
        toolPrint(toolName, `${parsedInput.server} ${parsedInput.uri}`);
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    send_mail: {
      description:
        "Send mail to one or more Lasso sessions, which read it at their next turn step",
      inputSchema: sendMailToolSchema,
      execute: ({ recipients, body }: SendMailTool) => {
        const sessionId = getState().session.sessionId;
        if (recipients.includes(sessionId)) {
          return {
            content: `Cannot send mail to your own session id ${sessionId}`,
            isError: true,
          };
        }
        const id = sendMail({
          senderSessionId: sessionId,
          recipients,
          body,
        });
        if (id === null) {
          return { content: "Failed to send the mail", isError: true };
        }
        return { content: String(id), isError: false };
      },
      presentCall: ({ input }: ToolCall) => {
        const parsedInput = sendMailToolSchema.parse(input);
        mailPrint({
          direction: "sent",
          recipientCount: parsedInput.recipients.length,
          letters: [
            {
              senderSessionId: getState().session.sessionId,
              body: parsedInput.body,
            },
          ],
        });
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    list_sessions: {
      description:
        "List Lasso sessions on this machine with their working directory, last heartbeat, and whether they are still alive; the caller's own row is marked with isSelf",
      inputSchema: z.object({}),
      execute: () => {
        const sessions = listSessions();
        if (sessions === null) {
          return { content: "Failed to list sessions", isError: true };
        }
        return { content: stringify(sessions, { space: 0 }), isError: false };
      },
      presentCall: ({ toolName }: ToolCall) => {
        toolPrint(toolName, "");
      },
      availableInReadOnly: true,
      availableInSubagent: true,
    },
    run_in_background: {
      description:
        "Start a bash command that keeps running after this turn returns, and get its pid",
      inputSchema: runInBackgroundToolSchema,
      execute: ({ command }: RunInBackgroundTool) => {
        const ownerSessionId = getState().session.sessionId;
        const pid = runInBackground(command, {
          kind: "command",
          ownerSessionId,
          onExit: (ended) => {
            reportProcessExit({
              ownerSessionId,
              body: formatProcessExitBody(ended),
            });
          },
        });
        if (pid === null) {
          return { content: "Failed to start the command", isError: true };
        }
        return { content: String(pid), isError: false };
      },
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, runInBackgroundToolSchema.parse(input).command);
      },
      availableInReadOnly: false,
      availableInSubagent: true,
    },
    read_process_output: {
      description:
        "Read the captured stdout, stderr, running state, and exit code of a background process",
      inputSchema: processPidToolSchema,
      execute: ({ pid }: ProcessPidTool) => {
        const processOutput = readProcessOutput(pid);
        if (processOutput === null) {
          return {
            content: `No process with pid ${String(pid)}`,
            isError: true,
          };
        }
        return {
          content: stringify(processOutput, { space: 0 }),
          isError: false,
        };
      },
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, String(processPidToolSchema.parse(input).pid));
      },
      availableInReadOnly: false,
      availableInSubagent: true,
    },
    stop_process: {
      description:
        "Stop a background process with SIGTERM, then SIGKILL if it is still running after a grace period",
      inputSchema: processPidToolSchema,
      execute: ({ pid }: ProcessPidTool) => stopSupervisedProcess(pid),
      presentCall: ({ toolName, input }: ToolCall) => {
        toolPrint(toolName, String(processPidToolSchema.parse(input).pid));
      },
      availableInReadOnly: false,
      availableInSubagent: true,
    },
    list_processes: {
      description:
        "List the background processes this session supervises, with their command, kind, start time, and state",
      inputSchema: z.object({}),
      execute: () => ({
        content: stringify(listProcesses(), { space: 0 }),
        isError: false,
      }),
      presentCall: ({ toolName }: ToolCall) => {
        toolPrint(toolName, "");
      },
      availableInReadOnly: false,
      availableInSubagent: true,
    },
    list_subagents: {
      description:
        "List the subagents this session launched, with their task, access scope, undelivered mail, and process state",
      inputSchema: z.object({}),
      execute: () => {
        const subagents = listSubagents();
        if (subagents === null) {
          return { content: "Failed to list subagents", isError: true };
        }
        return { content: stringify(subagents, { space: 0 }), isError: false };
      },
      presentCall: ({ toolName }: ToolCall) => {
        toolPrint(toolName, "");
      },
      availableInReadOnly: false,
      availableInSubagent: false,
    },
    launch_subagent: {
      description:
        "Start a subagent that runs one task in its own headless Lasso session, then waits for mail; it returns the pid and session id immediately, and the child reports by mail rather than returning a result",
      inputSchema: launchSubagentToolSchema,
      execute: ({ prompt, config, readOnly }: LaunchSubagentTool) => {
        const launchResult = launchSubagent({
          prompt,
          config,
          readOnly: readOnly === true,
        });
        if (launchResult === null) {
          return { content: "Failed to start the subagent", isError: true };
        }
        return { content: launchResult, isError: false };
      },
      presentCall: ({ toolName, input }: ToolCall) => {
        const parsedInput = launchSubagentToolSchema.parse(input);
        toolPrint(
          toolName,
          `[${parsedInput.config.model}] ${parsedInput.prompt}`,
          {
            maxLines: 2,
          },
        );
      },
      availableInReadOnly: false,
      availableInSubagent: false,
    },
  };
}

export const harnessTools = createHarnessTools({
  output: {
    toolPrint,
    printDoing: (text) => print.info(text),
  },
});

export type BuiltinToolName = keyof typeof harnessTools;

export function isBuiltinToolName(name: string): name is BuiltinToolName {
  return Object.hasOwn(harnessTools, name);
}

function getHarnessToolEntry(name: string): HarnessToolEntry | undefined {
  if (!isBuiltinToolName(name)) return undefined;
  return harnessTools[name];
}

export async function presentToolCall(
  toolCall: ToolCall,
  context: ToolCallContext,
) {
  const entry = getHarnessToolEntry(toolCall.toolName);
  if (entry === undefined) {
    toolPrint(toolCall.toolName, stringify(toolCall.input, { space: 0 }));
    return;
  }

  await entry.presentCall(toolCall, context);
}

export async function settleToolCall(
  toolCall: ToolCall & { succeeded: boolean },
  context: ToolCallContext,
) {
  const entry = getHarnessToolEntry(toolCall.toolName);
  if (entry === undefined || !("settleCall" in entry)) return;

  await entry.settleCall(toolCall, context);
}

function getMcpTools() {
  const tools: MCPToolSet = {};
  for (const toolSet of Object.values(getState().mcp.toolSets)) {
    Object.assign(tools, toolSet);
  }
  return tools;
}

type HarnessToolEntry = (typeof harnessTools)[BuiltinToolName];

function toModelTool(entry: HarnessToolEntry): Tool {
  if ("toModelOutput" in entry) {
    return {
      description: entry.description,
      inputSchema: entry.inputSchema,
      execute: entry.execute,
      toModelOutput: entry.toModelOutput,
    };
  }
  return {
    description: entry.description,
    inputSchema: entry.inputSchema,
    execute: entry.execute,
  };
}

function getModelTools(
  entries: Record<string, HarnessToolEntry>,
): Record<string, Tool> {
  const tools: Record<string, Tool> = {};
  for (const [name, entry] of Object.entries(entries)) {
    tools[name] = toModelTool(entry);
  }
  return tools;
}

function buildModelTools(predicate: (entry: HarnessToolEntry) => boolean) {
  return getModelTools(
    Object.fromEntries(
      Object.entries(harnessTools).filter(([, entry]) => predicate(entry)),
    ),
  );
}

const allModelTools = getModelTools(harnessTools);

const readOnlyModelTools = buildModelTools(
  (entry) => entry.availableInReadOnly,
);

const subagentModelTools = buildModelTools(
  (entry) => entry.availableInSubagent,
);

export function getActiveHarnessTools() {
  if (getState().terminal.isReadOnly) return readOnlyModelTools;
  if (getParentSessionId() !== null) return subagentModelTools;
  return allModelTools;
}

export function getBaseAgentTools() {
  return { ...getActiveHarnessTools(), ...getMcpTools() };
}

export function stringifyTools() {
  return stringify(getBaseAgentTools(), { space: 0 });
}

export async function deleteExpiredWebpageFiles() {
  const webpagesDir = getWebpagesDir();
  const webpagesDirExistsResult = tryCatch(() =>
    fsDeps.existsSync(webpagesDir),
  );
  if (!webpagesDirExistsResult.ok) {
    print.error(
      `Failed to check if ${webpagesDir} exists. Error: ${getMessageFromError(webpagesDirExistsResult.error)}`,
    );
    return;
  }
  if (!webpagesDirExistsResult.value) return;

  interface WebpageFileInfo {
    absolutePath: string;
    timestampMs: number;
  }

  const webpageFiles: WebpageFileInfo[] = [];
  const readdirResult = await tryCatchAsync(fsDeps.readdir(webpagesDir));
  if (!readdirResult.ok) {
    print.error(
      `Failed to read ${webpagesDir}. Error: ${getMessageFromError(readdirResult.error)}`,
    );
    return;
  }
  for (const name of readdirResult.value) {
    const fullPath = join(webpagesDir, name);
    const statResult = await tryCatchAsync(fsDeps.stat(fullPath));
    if (!statResult.ok) continue;
    if (!statResult.value.isFile()) continue;

    const fileName = basename(name, extname(name));
    const parts = fileName.split("-");
    const lastPart = parts.at(-1);
    if (lastPart === undefined) continue;

    const timestampMs = Number(lastPart);
    if (Number.isNaN(timestampMs)) continue;

    if (extname(name) !== ".md") continue;

    webpageFiles.push({
      absolutePath: fullPath,
      timestampMs,
    });
  }

  for (const { absolutePath, timestampMs } of webpageFiles) {
    const oneDay = 1_000 * 60 * 60 * 24;
    if (timestampMs + oneDay < Date.now()) {
      await tryCatchAsync(fsDeps.unlink(absolutePath));
    }
  }
}
