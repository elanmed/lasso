import os from "node:os";
import { extname, join } from "node:path";
import TurndownService from "turndown";
import { type FilePart, tool } from "ai";
import { z } from "zod";
import { childProcessDeps, fsDeps } from "./deps.ts";
import { actions, getState } from "./state.ts";
import { getWebpagesDir } from "./paths.ts";
import {
  formatCount,
  getMessageFromError,
  getTimeoutError,
  isAbortError,
  tryCatchAsync,
  stringify,
  normalizeNewline,
} from "./utils.ts";
import { listSessions } from "./sessions.ts";
import { sendMail } from "./mail.ts";
import { launchNonBlockingSubagent, runSubagentTask } from "./subagents.ts";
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

export type ToolCallPresenter = (
  toolCall: ToolCall,
  context: ToolCallContext,
) => Promise<void> | void;

function presented<TOOL extends object>(
  definition: TOOL,
  presentCall: ToolCallPresenter,
) {
  return { ...definition, presentCall };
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

export function getDeclaredFilePaths(toolCall: ToolCall) {
  if (toolCall.toolName !== "bash") return [];

  const parsedInput = bashToolInputSchema.safeParse(toolCall.input);
  if (!parsedInput.success) return [];
  if (parsedInput.data.fileSystemAccessType !== "create-update-delete") {
    return [];
  }

  return parsedInput.data.filePaths;
}

export async function executeBashTool(
  { command: bashCommand }: BashToolInput,
  signal?: AbortSignal,
): Promise<ToolResult> {
  const bashPromise = childProcessDeps.exec(bashCommand, {
    shell: "/bin/bash",
    ...(signal === undefined ? undefined : { signal }),
  });
  bashPromise.child.stdin?.end();
  const bashResult = await tryCatchAsync(bashPromise);
  if (!bashResult.ok) {
    if (isAbortError(bashResult.error)) {
      const timeoutError = getTimeoutError(signal);
      if (timeoutError !== null) {
        return { content: getMessageFromError(timeoutError), isError: true };
      }
      throw bashResult.error;
    }

    const error = getMessageFromError(bashResult.error);
    return {
      content: error,
      isError: true,
    };
  }
  return {
    content: stringify(
      {
        stdout: bashResult.value.stdout,
        stderr: bashResult.value.stderr,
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

export const mcpResourceTools = {
  mcp_list_resources: presented(
    tool({
      description: "List the resources of an mcp server",
      inputSchema: mcpListResourcesSchema,
      execute: (args) => executeMcpListResourcesTool(args),
    }),
    ({ input }) => {
      toolPrint(
        "mcp_list_resources",
        mcpListResourcesSchema.parse(input).server,
      );
    },
  ),
  mcp_read_resource: presented(
    tool({
      description: "Read a resource from an mcp server",
      inputSchema: mcpReadResourceSchema,
      execute: (args) => executeMcpReadResourceTool(args),
    }),
    ({ input }) => {
      const parsedInput = mcpReadResourceSchema.parse(input);
      toolPrint(
        "mcp_read_resource",
        `${parsedInput.server} ${parsedInput.uri}`,
      );
    },
  ),
};

export function createSubagentSafeTools(output: ToolOutput) {
  return {
    web_fetch_html: presented(
      tool({
        description:
          "Fetch a web page by URL and return its readable content, parsed to extract the main article.",
        inputSchema: webFetchToolSchema,
        execute: (args, opts) =>
          executeWebFetchHtmlTool(args, opts.abortSignal, output),
      }),
      ({ input }) => {
        toolPrint("web_fetch_html", webFetchToolSchema.parse(input).href);
      },
    ),
    web_fetch_json: presented(
      tool({
        description:
          "Fetch a JSON API endpoint by URL and return the parsed JSON response.",
        inputSchema: webFetchToolSchema,
        execute: (args, opts) =>
          executeWebFetchJsonTool(args, opts.abortSignal, output),
      }),
      ({ input }) => {
        toolPrint("web_fetch_json", webFetchToolSchema.parse(input).href);
      },
    ),
    load_skill: presented(
      tool({
        description: "Load a skill to get specialized instructions",
        inputSchema: loadSkillToolSchema,
        execute: (args) => loadSkillTool(args),
      }),
      ({ input }) => {
        toolPrint("load_skill", loadSkillToolSchema.parse(input).name);
      },
    ),
    bash: presented(
      tool({
        description: "Execute a bash command and return its output.",
        inputSchema: bashToolInputSchema,
        execute: (args, opts) => {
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
      }),
      async ({ toolCallId, input }, { toolCallDiffer }) => {
        const parsedInput = bashToolInputSchema.parse(input);
        toolPrint("bash", parsedInput.command);
        if (parsedInput.fileSystemAccessType === "create-update-delete") {
          await toolCallDiffer.setTempFiles(toolCallId, parsedInput.filePaths);
        }
      },
    ),
    read_image: presented(
      tool({
        description: "Read an image file from disk so you can look at it",
        inputSchema: readImageSchema,
        execute: (args, opts) => executeReadImageTool(args, opts.abortSignal),
        toModelOutput: ({ output }) => {
          if (output.isError) {
            return { type: "text", value: output.content };
          }

          const filePart = {
            type: "file",
            data: { type: "data", data: output.base64Data },
            mediaType: output.mediaType,
          } satisfies FilePart;

          return {
            type: "content",
            value: [filePart],
          };
        },
      }),
      ({ input }) => {
        toolPrint("read_image", readImageSchema.parse(input).filePath);
      },
    ),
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

export const createSubagentTaskSchema = z.object({
  prompt: z
    .string()
    .describe("The prompt describing the task for the subagent"),
  access: z
    .enum(["read-only", "read-write"])
    .describe(
      "Whether the subagent may make changes (read-write) or only investigate (read-only)",
    ),
  model: subagentModelSchema,
});

export const launchNonBlockingSubagentToolSchema = z.object({
  prompt: z.string().describe("The task for the non-blocking subagent"),
  model: subagentModelSchema,
  readOnly: z
    .boolean()
    .optional()
    .describe(
      "Whether the subagent may only investigate, without any write tools",
    ),
});

export const launchBlockingSubagentToolSchema = z.object({
  tasks: z
    .array(createSubagentTaskSchema)
    .describe("The independent subagent tasks to run in parallel"),
});

export type LaunchBlockingSubagentTool = z.infer<
  typeof launchBlockingSubagentToolSchema
>;

export type CreateSubagentTask = z.infer<typeof createSubagentTaskSchema>;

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

export async function launchBlockingSubagentTool(
  { tasks }: LaunchBlockingSubagentTool,
  signal?: AbortSignal,
): Promise<ToolResult> {
  const results = await Promise.all(
    tasks.map((task) =>
      runSubagentTask(
        {
          prompt: task.prompt,
          model: task.model,
          readOnly: task.access === "read-only",
        },
        signal,
      ),
    ),
  );

  return {
    isError: results.some((result) => result.isError),
    content: stringify(results, { space: 2 }),
  };
}

const subagentSafeTools = createSubagentSafeTools({
  toolPrint,
  printDoing: (text) => print.info(text),
});

export const sendMailToolSchema = z.object({
  recipients: z
    .array(z.string())
    .min(1)
    .describe("The session ids to send the message to"),
  body: z.string().describe("The mail text"),
});

const mailAndSessionTools = {
  send_mail: presented(
    tool({
      description:
        "Send mail to one or more Lasso sessions, which read it at their next turn step",
      inputSchema: sendMailToolSchema,
      execute: ({ recipients, body }) => {
        const id = sendMail({
          senderSessionId: getState().session.sessionId,
          recipients,
          body,
        });
        if (id === null) {
          return { content: "Failed to send the mail", isError: true };
        }
        return { content: String(id), isError: false };
      },
    }),
    ({ input }) => {
      const parsedInput = sendMailToolSchema.parse(input);
      mailPrint(
        "outgoing",
        `Mail to ${formatCount("session", "sessions", parsedInput.recipients.length)}`,
        parsedInput.body,
      );
    },
  ),
  list_sessions: presented(
    tool({
      description:
        "List Lasso sessions on this machine with their working directory, last heartbeat, and whether they are still alive",
      inputSchema: z.object({}),
      execute: () => {
        const sessions = listSessions();
        if (sessions === null) {
          return { content: "Failed to list sessions", isError: true };
        }
        return { content: stringify(sessions, { space: 0 }), isError: false };
      },
    }),
    () => {
      toolPrint("list_sessions", "");
    },
  ),
};

export const runInBackgroundToolSchema = z.object({
  command: z.string().describe("The bash command to run"),
});

export const processIdToolSchema = z.object({
  id: z
    .string()
    .describe(
      "The process id from a run_in_background or launch_non_blocking_subagent result",
    ),
});

function stopSupervisedProcess(id: string): ToolResult {
  const output = readProcessOutput(id);
  if (output === null) {
    return { content: `No process with id ${id}`, isError: true };
  }
  if (!output.isRunning) {
    return { content: `Process ${id} is not running`, isError: true };
  }
  stopProcess(id);
  return { content: `Stopped process ${id}`, isError: false };
}

const backgroundProcessTools = {
  run_in_background: presented(
    tool({
      description:
        "Start a bash command that keeps running after this turn returns, and get its process id",
      inputSchema: runInBackgroundToolSchema,
      execute: ({ command }) => {
        const id = runInBackground(command, {});
        if (id === null) {
          return { content: "Failed to start the command", isError: true };
        }
        return { content: id, isError: false };
      },
    }),
    ({ input }) => {
      toolPrint(
        "run_in_background",
        runInBackgroundToolSchema.parse(input).command,
      );
    },
  ),
  read_process_output: presented(
    tool({
      description:
        "Read the captured stdout, stderr, running state, and exit code of a background process",
      inputSchema: processIdToolSchema,
      execute: ({ id }) => {
        const output = readProcessOutput(id);
        if (output === null) {
          return { content: `No process with id ${id}`, isError: true };
        }
        return { content: stringify(output, { space: 0 }), isError: false };
      },
    }),
    ({ input }) => {
      toolPrint("read_process_output", processIdToolSchema.parse(input).id);
    },
  ),
  stop_process: presented(
    tool({
      description:
        "Stop a background process with SIGTERM, then SIGKILL if it is still running after a grace period",
      inputSchema: processIdToolSchema,
      execute: ({ id }) => stopSupervisedProcess(id),
    }),
    ({ input }) => {
      toolPrint("stop_process", processIdToolSchema.parse(input).id);
    },
  ),
  list_processes: presented(
    tool({
      description:
        "List the background processes this session supervises, with their command, start time, and state",
      inputSchema: z.object({}),
      execute: () => ({
        content: stringify(listProcesses(), { space: 0 }),
        isError: false,
      }),
    }),
    () => {
      toolPrint("list_processes", "");
    },
  ),
};

const nonBlockingSubagentTools = {
  launch_non_blocking_subagent: presented(
    tool({
      description:
        "Start a non-blocking subagent that runs a task in its own headless Lasso session, then waits for mail; returns its process id and session id immediately",
      inputSchema: launchNonBlockingSubagentToolSchema,
      execute: ({ prompt, model, readOnly }) => {
        const id = launchNonBlockingSubagent({
          prompt,
          model,
          readOnly: readOnly === true,
        });
        if (id === null) {
          return { content: "Failed to start the subagent", isError: true };
        }
        return { content: id, isError: false };
      },
    }),
    ({ input }) => {
      const parsedInput = launchNonBlockingSubagentToolSchema.parse(input);
      toolPrint(
        "launch_non_blocking_subagent",
        `[${parsedInput.model}] ${parsedInput.prompt}`,
        { maxLines: 2 },
      );
    },
  ),
  stop_non_blocking_subagent: presented(
    tool({
      description:
        "Stop a non-blocking subagent by the process id from the launch result; this is the same signal path as stop_process",
      inputSchema: processIdToolSchema,
      execute: ({ id }) => stopSupervisedProcess(id),
    }),
    ({ input }) => {
      toolPrint(
        "stop_non_blocking_subagent",
        processIdToolSchema.parse(input).id,
      );
    },
  ),
};

const blockingSubagentTools = {
  launch_blocking_subagent: presented(
    tool({
      description:
        "Launch parallel subagents for independent investigation or implementation. Prefer read-only subagents for parallel work to avoid conflicts. Read-only subagents can fetch web content, inspect files, and load skills; read-write subagents can modify files or execute commands.",
      inputSchema: launchBlockingSubagentToolSchema,
      execute: (args, opts) =>
        launchBlockingSubagentTool(args, opts.abortSignal),
    }),
    ({ input }) => {
      const parsedInput = launchBlockingSubagentToolSchema.parse(input);
      for (const task of parsedInput.tasks) {
        toolPrint(
          "launch_blocking_subagent",
          `[${task.model}] ${task.prompt}`,
          { maxLines: 2 },
        );
      }
    },
  ),
};

const baseAgentTools = {
  ...subagentSafeTools,
  ...mcpResourceTools,
  ...mailAndSessionTools,
};

export const harnessTools = {
  ...baseAgentTools,
  ...backgroundProcessTools,
  ...nonBlockingSubagentTools,
  ...blockingSubagentTools,
};

export type BuiltinToolName = keyof typeof harnessTools;

export function isBuiltinToolName(name: string): name is BuiltinToolName {
  return Object.hasOwn(harnessTools, name);
}

export async function presentToolCall(
  toolCall: ToolCall,
  context: ToolCallContext,
) {
  if (!isBuiltinToolName(toolCall.toolName)) {
    toolPrint(
      `[mcp] ${toolCall.toolName}`,
      stringify(toolCall.input, { space: 0 }),
    );
    return;
  }

  await harnessTools[toolCall.toolName].presentCall(toolCall, context);
}

export async function settleToolCall(
  { toolName, toolCallId, input, succeeded }: ToolCall & { succeeded: boolean },
  context: ToolCallContext,
) {
  if (toolName !== "bash") return;

  const parsedInput = bashToolInputSchema.parse(input);
  if (parsedInput.fileSystemAccessType !== "create-update-delete") return;

  if (!succeeded) {
    await context.toolCallDiffer.cleanupToolCallIdTempFiles(toolCallId);
    return;
  }

  await context.toolCallDiffer.diffAndCleanup(
    toolCallId,
    parsedInput.filePaths,
  );
}

export function getBaseAgentTools() {
  const tools = getState().terminal.isReadOnly ? baseAgentTools : harnessTools;
  return { ...tools, ...getState().mcp.tools };
}

export function stringifyTools() {
  return stringify(getBaseAgentTools(), { space: 0 });
}
