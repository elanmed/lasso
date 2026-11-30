import { join, dirname, resolve } from "node:path";
import readline from "node:readline/promises";
import { once } from "node:events";
import { stdin, stdout } from "node:process";
import { type ModelMessage as AiModelMessage } from "ai";
import { z } from "zod";
import {
  assertAtBuildtime,
  isAbortError,
  tryCatchAsync,
  getMessageFromError,
  markdownFence,
  removeMediaReplacer,
  stringify,
  assertAtRuntime,
  tryCatch,
  normalizeNewline,
  getShortId,
  getPrettyDuration,
  parseFrontMatter,
  isReadlineClosedError,
  sleep,
  gitGlobWithFallback,
  writeDebugLog,
  bold,
  formatCount,
  wrapInColor,
} from "./utils.ts";
import { purgeExpiredMail } from "./mail.ts";
import { stageMail, waitForMail } from "./inbox.ts";
import { actions, getState, type ContextEntry, type Skill } from "./state.ts";
import { aiDeps, childProcessDeps, fsDeps, processDeps } from "./deps.ts";
import {
  getDebugLogDir,
  getTempFilePath,
  getGlobalAgentSkillDir,
  getGlobalContextDir,
  getGlobalSkillDir,
  getLocalAgentSkillDir,
  getLocalSkillDir,
} from "./paths.ts";
import {
  getConversationSummaryPrompt,
  getMergeSummariesPrompt,
} from "./prompts.ts";
import {
  maxTokenCountPerSummary,
  type ModelMessage,
  type ModelSummary,
} from "./schemas.ts";
import {
  getUnicodeChar,
  print,
  createParallelPerformanceLogger,
  printNewline,
  startLoadingState,
  stopLoadingState,
  printSessionStartDate,
  mailPrint,
  toolPrint,
  streamingSupportedWithSpacing,
  createFencePrint,
} from "./printing.ts";
import type {
  ParallelPerformanceLogger,
  LogIdToLabel,
  SpacingOpts,
} from "./printing.ts";
import {
  interruptContent,
  getAppendedConversationMessages,
  getAppendedTranscript,
  syncSessionFile,
  initSessionFile,
  deleteExpiredSessionFiles,
  deleteExpiredWebpageFiles,
  listSessionFiles,
} from "./session.ts";
import {
  initStateFromConfig,
  initStateFirst,
  getLanguageModel,
} from "./config.ts";
import { initMcpState, getMcpLogIdToLabel } from "./mcp.ts";
import {
  appendModelUsage,
  syncInitialModelUsageForLimitWindow,
  getPrettyTokenUsage,
} from "./usage.ts";
import {
  launchBlockingSubagentToolSchema,
  launchNonBlockingSubagentToolSchema,
  getBaseAgentTools,
  createToolCallDiffer,
  bashToolInputSchema,
  isBuiltinToolName,
  loadSkillToolSchema,
  mcpListResourcesSchema,
  mcpReadResourceSchema,
  processIdToolSchema,
  readImageSchema,
  runInBackgroundToolSchema,
  sendMailToolSchema,
  timeoutSettings,
  webFetchToolSchema,
  type BuiltinToolName,
} from "./tools.ts";
import {
  getSystemContent,
  compactTriggerRatio,
  getDefaultedContextWindow,
  maxCharCountPerSummary,
  getMaxNumberSummaries,
  getRequestInputOverheadTokensApprox,
  getApproxRequestInputTokens,
  resolveRequestInputTokens,
  getPrettyContextWindowUsage,
  strToApproxTokens,
  orApproxTokens,
  getRequestInputCharLength,
  getRequestInputOverheadStr,
} from "./tokens.ts";
import {
  contextFileSkillNamePrefix,
  shouldResolveSlashCommand,
  getAvailableSlashCommands,
  mutedStdout,
  initSigInt,
  createCommands,
  cancelPendingQuestionForMail,
  isApiStreamCancelledForSteering,
  isQuestionCancelledForEditor,
  isQuestionCancelledForMail,
  isQuestionCancelledForSigInt,
} from "./commands.ts";

export const fencePrint = createFencePrint({
  sessionInfoSegments: [
    () => getPrettyApiDuration(),
    () => getPrettyTokenUsage(),
    () => getPrettyContextWindowUsage(),
  ],
});

const commands = createCommands({
  reloadState: () => initStateRepeatable(),
  onExitRequested: () => exitSession(),
});
export const { resolveSlashCommand, initKeypress } = commands;

export function getContextFilesStr(contextEntries: ContextEntry[]) {
  if (contextEntries.length === 0) return "";

  const contextFilesList = contextEntries
    .map(
      (entry) => `## Path: ${entry.filePath}

${normalizeNewline(entry.content)}`,
    )
    .join("\n\n");

  return `# [lasso] AGENTS.md context files

${contextFilesList}`;
}

export async function getContextEntries() {
  const agentFileDirs: string[] = [processDeps.cwd(), getGlobalContextDir()];

  const entries: ContextEntry[] = [];

  for (const agentFileDir of agentFileDirs) {
    const filePath = join(agentFileDir, "AGENTS.md");
    const filePathExistsResult = tryCatch(() => fsDeps.existsSync(filePath));
    if (!filePathExistsResult.ok) {
      print.error(
        `Failed to check if ${filePath} exists. Error: ${getMessageFromError(filePathExistsResult.error)}`,
      );
      continue;
    }
    if (!filePathExistsResult.value) continue;
    const readResult = await tryCatchAsync(fsDeps.readFile(filePath, "utf8"));
    if (!readResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to read the agent file at \`${filePath}\`, ignoring. Error: ${getMessageFromError(readResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    entries.push({ filePath, content: readResult.value });
  }

  return entries;
}

const skillMetadataSchema = z.object({
  name: z.string(),
  description: z.string(),
  "disable-model-invocation": z.boolean().optional(),
});

export type SkillMetadata = z.infer<typeof skillMetadataSchema>;

export function getSkillsStr(skills: Skill[]) {
  if (skills.length === 0) return "";

  const skillsFormatted = skills
    .filter((skill) => skill.disableModelInvocation !== true)
    .map((skill) => `- ${skill.name}: ${skill.description}`)
    .join("\n");

  return `# [lasso] Skills

Use the \`load_skill\` tool to load a skill when the user's request
would benefit from specialized instructions.

## Available skills:

${skillsFormatted}`;
}

export async function getSkills() {
  const seenSkills = new Set<string>();
  const skillGrandparentDirs = [
    ...getState().config.customSkillDirs,
    getLocalSkillDir(),
    getLocalAgentSkillDir(),
    getGlobalSkillDir(),
    getGlobalAgentSkillDir(),
  ];
  const skills: Skill[] = [];
  const skillPaths: string[] = [];

  for (const skillGrandparentDir of skillGrandparentDirs) {
    const glob = resolve(processDeps.cwd(), skillGrandparentDir, "**/SKILL.md");
    const globResult = await tryCatchAsync(fsDeps.glob(glob));
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the skill files in \`${skillGrandparentDir}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    skillPaths.push(...globResult.value);
  }

  for (const skillPath of skillPaths) {
    const skill = await getSkillJSON(skillPath);
    if (skill === null) continue;

    if (seenSkills.has(skill.name)) continue;
    seenSkills.add(skill.name);
    skills.push(skill);
  }

  const agentFileGlobResult = await gitGlobWithFallback("**/AGENTS.md");
  if (!agentFileGlobResult.ok) {
    actions.content.appendConfigWarningMessage(
      `Failed to list the agent files, ignoring. Error: ${getMessageFromError(agentFileGlobResult.error, { forceSingleLine: true })}`,
    );
    return skills;
  }

  for (const agentFilePath of agentFileGlobResult.value) {
    const isRootAgentsMd = agentFilePath === "AGENTS.md";
    if (isRootAgentsMd) continue;
    const readResult = await tryCatchAsync(
      fsDeps.readFile(agentFilePath, "utf8"),
    );
    if (!readResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to read the agent file at \`${agentFilePath}\`, ignoring. Error: ${getMessageFromError(readResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    const dir = dirname(agentFilePath);

    const skill: Skill = {
      content: readResult.value,
      description: `Context relevant for ${dir}`,
      dir,
      name: `${contextFileSkillNamePrefix}-${dir}`,
    };
    skills.push(skill);
  }

  return skills;
}

export async function getSkillJSON(skillMdPath: string) {
  const readResult = await tryCatchAsync(fsDeps.readFile(skillMdPath, "utf8"));
  if (!readResult.ok) {
    actions.content.appendConfigWarningMessage(
      `Failed to read the skill at ${skillMdPath}, ignoring. Error: ${getMessageFromError(readResult.error)}`,
    );
    return null;
  }

  const parsed = parseFrontMatter(readResult.value);
  if (parsed === null) {
    actions.content.appendConfigWarningMessage(
      `Malformed skill at ${skillMdPath}! A skill's front matter must contain valid YAML between \`---\` and \`---\`.`,
    );
    return null;
  }
  const parseResult = skillMetadataSchema.safeParse(parsed.data);
  if (!parseResult.success) {
    actions.content.appendConfigWarningMessage(
      `Malformed skill at ${skillMdPath}! A skill's front matter must contain a \`name\`, a \`description\`, and an optional boolean \`disable-model-invocation\` field.`,
    );
    return null;
  }

  const skill: Skill = {
    content: parsed.body,
    dir: dirname(skillMdPath),
    name: parseResult.data.name,
    description: parseResult.data.description,
  };

  if (parseResult.data["disable-model-invocation"] !== undefined) {
    skill.disableModelInvocation = parseResult.data["disable-model-invocation"];
  }

  return skill;
}

export function getPrettyApiDuration({
  includeMicroseconds = false,
}: { includeMicroseconds?: boolean } = {}) {
  const startTime = getState().usage.apiStartTime;
  assertAtRuntime(startTime !== null);
  const endTime = getState().usage.apiEndTime;
  assertAtRuntime(endTime !== null);

  return getPrettyDuration(startTime, endTime, { includeMicroseconds });
}

export function debugLog(content: string) {
  void writeDebugLog(
    getState().debug.debugLog,
    getState().debug.debugLogPath,
    content,
  );
}

export async function initStateFromFs({
  performanceLogger,
}: {
  performanceLogger: ParallelPerformanceLogger;
}) {
  syncInitialModelUsageForLimitWindow();
  await deleteExpiredSessionFiles();
  actions.session.setFiles(await listSessionFiles());

  performanceLogger.start("context");
  const contextEntries = await getContextEntries();
  actions.content.setContextEntries(contextEntries);
  actions.content.setContextStr(getContextFilesStr(contextEntries));
  performanceLogger.end("context");

  performanceLogger.start("skills");
  const skills = await getSkills();
  actions.content.setSkills(skills);
  actions.content.setAvailableSkillsStr(getSkillsStr(skills));
  performanceLogger.end("skills");

  performanceLogger.start("commands");
  const slashCommands = await getAvailableSlashCommands();
  actions.content.setSlashCommands(slashCommands);
  performanceLogger.end("commands");
}

export async function initStateRepeatable() {
  const { globalConfig, localConfig } = await initStateFirst();
  initStateFromConfig({ globalConfig, localConfig });

  const performanceLogger = createParallelPerformanceLogger({
    logDuration: !getState().config.suppressStartupDurations,
    logIdToLabel: getStartupLogIdToLabel(),
  });
  performanceLogger.printAllLabels();

  initSessionFile();

  await Promise.all([
    initMcpState({ performanceLogger }),
    initStateFromFs({ performanceLogger }),
  ]);
}

export function getStartupLogIdToLabel(): LogIdToLabel {
  return getMcpLogIdToLabel().concat([
    ["context", "Reading context files: "],
    ["skills", "Reading skills: "],
    ["commands", "Reading slash commands: "],
  ]);
}

export async function initBatAvailable() {
  const batResult = await tryCatchAsync(childProcessDeps.exec("bat --version"));
  actions.content.setBatAvailable(batResult.ok);
  if (!batResult.ok) {
    actions.content.appendConfigWarningMessage(
      `\`bat\` is not available; consider installing it to properly render markdown responses`,
    );
  }
}

function initTempFilePaths() {
  actions.terminal.setTempFilePaths({
    editor: getTempFilePath({ pathPrefix: "lasso-editor" }),
    recorder: getTempFilePath({
      pathPrefix: "lasso-recorder",
      extension: "wav",
    }),
    pager: getTempFilePath({ pathPrefix: "lasso-pager" }),
  });
}

export async function initState({
  onEditorReady,
}: {
  onEditorReady?: () => void;
} = {}) {
  const { globalConfig, localConfig } = await initStateFirst();
  const debugLogPath = join(getDebugLogDir(), `debug-${getShortId()}.log`);
  actions.debug.setLogPath(debugLogPath);

  initStateFromConfig({ globalConfig, localConfig });

  const performanceLogger = createParallelPerformanceLogger({
    logDuration: !getState().config.suppressStartupDurations,
    logIdToLabel: getStartupLogIdToLabel(),
  });
  performanceLogger.printAllLabels();

  initSessionFile();
  purgeExpiredMail();
  initTempFilePaths();
  onEditorReady?.();

  await Promise.all([
    initMcpState({ performanceLogger }),
    initStateFromFs({ performanceLogger }),
    deleteExpiredWebpageFiles(),
    initBatAvailable(),
  ]);
}

export function getProviderOptions() {
  if (getState().config.gateway === "opencode") {
    return {
      openai: { store: false },
    };
  }
  return {};
}

interface ToolCallStart {
  toolCallId: string;
  input: unknown;
}

type ToolCallStartPrinter = (
  toolCall: ToolCallStart,
  context: { toolCallDiffer: ReturnType<typeof createToolCallDiffer> },
) => Promise<void> | void;

const builtinToolCallStartPrinters: Record<
  BuiltinToolName,
  ToolCallStartPrinter
> = {
  bash: async ({ toolCallId, input }, { toolCallDiffer }) => {
    const parsedInput = bashToolInputSchema.parse(input);
    toolPrint("bash", parsedInput.command);
    if (parsedInput.fileSystemAccessType === "create-update-delete") {
      await toolCallDiffer.setTempFiles(toolCallId, parsedInput.filePaths);
    }
  },
  web_fetch_html: ({ input }) => {
    toolPrint("web_fetch_html", webFetchToolSchema.parse(input).href);
  },
  web_fetch_json: ({ input }) => {
    toolPrint("web_fetch_json", webFetchToolSchema.parse(input).href);
  },
  load_skill: ({ input }) => {
    toolPrint("load_skill", loadSkillToolSchema.parse(input).name);
  },
  read_image: ({ input }) => {
    toolPrint("read_image", readImageSchema.parse(input).filePath);
  },
  mcp_list_resources: ({ input }) => {
    toolPrint("mcp_list_resources", mcpListResourcesSchema.parse(input).server);
  },
  mcp_read_resource: ({ input }) => {
    const parsedInput = mcpReadResourceSchema.parse(input);
    toolPrint("mcp_read_resource", `${parsedInput.server} ${parsedInput.uri}`);
  },
  send_mail: ({ input }) => {
    const parsedInput = sendMailToolSchema.parse(input);
    mailPrint(
      "outgoing",
      `Mail to ${formatCount("session", "sessions", parsedInput.recipients.length)}`,
      parsedInput.body,
    );
  },
  list_sessions: () => {
    toolPrint("list_sessions", "");
  },
  run_in_background: ({ input }) => {
    toolPrint(
      "run_in_background",
      runInBackgroundToolSchema.parse(input).command,
    );
  },
  read_process_output: ({ input }) => {
    toolPrint("read_process_output", processIdToolSchema.parse(input).id);
  },
  stop_process: ({ input }) => {
    toolPrint("stop_process", processIdToolSchema.parse(input).id);
  },
  list_processes: () => {
    toolPrint("list_processes", "");
  },
  launch_non_blocking_subagent: ({ input }) => {
    const parsedInput = launchNonBlockingSubagentToolSchema.parse(input);
    toolPrint(
      "launch_non_blocking_subagent",
      `[${parsedInput.model}] ${parsedInput.prompt}`,
      { maxLines: 2 },
    );
  },
  stop_non_blocking_subagent: ({ input }) => {
    toolPrint(
      "stop_non_blocking_subagent",
      processIdToolSchema.parse(input).id,
    );
  },
  launch_blocking_subagent: ({ input }) => {
    const parsedInput = launchBlockingSubagentToolSchema.parse(input);
    for (const task of parsedInput.tasks) {
      toolPrint("launch_blocking_subagent", `[${task.model}] ${task.prompt}`, {
        maxLines: 2,
      });
    }
  },
};

export async function resolveApiCall(userInput: string) {
  const toolCallDiffer = createToolCallDiffer();
  const userMessage: AiModelMessage = {
    role: "user",
    content: userInput,
  };
  const systemContent = getSystemContent();

  actions.conversation.resetToolEditDiffs();
  actions.usage.setApiStartTime();

  const abortController = new AbortController();
  actions.abortControllers.setApiStream(abortController);

  startLoadingState();
  await syncSessionFile({
    messages: getAppendedConversationMessages(userMessage),
  });

  const generateTextResult = await tryCatchAsync(
    aiDeps.generateText({
      model: getLanguageModel(getState().config.model),
      reasoning: getState().config.reasoning,
      instructions: systemContent,
      messages: [...getState().conversation.messages] as AiModelMessage[],
      tools: getBaseAgentTools(),
      stopWhen: aiDeps.isLoopFinished(),
      abortSignal: abortController.signal,
      timeout: timeoutSettings,
      onToolExecutionStart: async ({ toolCall }) => {
        if (!isBuiltinToolName(toolCall.toolName)) {
          toolPrint(
            `[mcp] ${toolCall.toolName}`,
            stringify(toolCall.input, { space: 0 }),
          );
          return;
        }
        await builtinToolCallStartPrinters[toolCall.toolName](toolCall, {
          toolCallDiffer,
        });
      },
      onToolExecutionEnd: async ({ toolCall, toolOutput }) => {
        if (toolCall.toolName !== "bash") return;
        const success = toolOutput.type === "tool-result";

        const bashSchemaResult = bashToolInputSchema.parse(toolCall.input);
        if (bashSchemaResult.fileSystemAccessType === "create-update-delete") {
          if (!success) {
            await toolCallDiffer.cleanupToolCallIdTempFiles(
              toolCall.toolCallId,
            );
            return;
          }
          await toolCallDiffer.diffAndCleanup(
            toolCall.toolCallId,
            bashSchemaResult.filePaths,
          );
        }
      },
      onStepEnd: async ({ usage, text, response }) => {
        appendModelUsage(usage);

        const transcriptEntry =
          text === ""
            ? getAppendedTranscript()
            : getAppendedTranscript({
                message: text,
                role: "assistant",
                timestamp: Date.now(),
              });

        await syncSessionFile({
          transcript: transcriptEntry,
          messages: getAppendedConversationMessages(...response.messages),
        });

        const stepInputTokens =
          usage.inputTokens ?? getApproxRequestInputTokens();
        const stepOutputTokens = orApproxTokens(usage.outputTokens, text);

        actions.usage.setRequestInputTokens(stepInputTokens + stepOutputTokens);
        actions.usage.setRequestInputTokensCharLength(
          getRequestInputCharLength(),
        );
        actions.usage.setRequestInputTokensStale(false);
      },
      // NOTE: usage isn't provided on error, can't be accounted for
      onStepError: async ({ error }: { error: unknown }) => {
        if (!isAbortError(error)) return;

        const message: AiModelMessage = {
          role: "assistant",
          content: interruptContent,
        };
        await syncSessionFile({
          transcript: getAppendedTranscript({
            message: interruptContent,
            role: "assistant",
            timestamp: Date.now(),
          }),
          messages: getAppendedConversationMessages(message),
        });
      },
      prepareStep: async ({ stepNumber }) => {
        await maybeCompact({
          userInput: stepNumber === 0 ? userInput : "",
        });
        return {
          messages: getState().conversation.messages as AiModelMessage[],
        };
      },
      providerOptions: getProviderOptions(),
    }),
  );
  stopLoadingState();
  actions.abortControllers.setApiStream(null);
  actions.usage.setApiEndTime();

  if (!generateTextResult.ok) {
    actions.usage.setRequestInputTokensStale(true);
    await toolCallDiffer.cleanupAllTempFiles();

    if (isAbortError(generateTextResult.error)) {
      if (isApiStreamCancelledForSteering(abortController)) {
        print.doing("Steering" + getUnicodeChar("…"));
        return null;
      }

      if (getState().terminal.editorInputValue !== null) {
        await resolveInterruptWithEditorContent();
      }
      return null;
    }

    print.error(getMessageFromError(generateTextResult.error));
    return null;
  }

  return generateTextResult.value.text;
}

export async function getMergedSummaries({
  summaries,
  abortSignal,
}: {
  summaries: ModelSummary[];
  abortSignal: AbortSignal;
}) {
  const maxNumberSummaries = getMaxNumberSummaries();

  if (summaries.length < maxNumberSummaries) {
    return summaries;
  }

  let smallestSecondSummaryIdx = -1;
  let smallestFirstSummaryIdx = -1;

  let smallestSummaryCompactedAt = Infinity;
  for (let idx = 0; idx < summaries.length - 1; idx++) {
    const firstSummary = summaries[idx];
    assertAtBuildtime(firstSummary !== undefined);

    const secondSummary = summaries[idx + 1];
    assertAtBuildtime(secondSummary !== undefined);

    const largerCompactedAt = Math.max(
      firstSummary.compactedAt,
      secondSummary.compactedAt,
    );
    if (largerCompactedAt < smallestSummaryCompactedAt) {
      smallestSummaryCompactedAt = largerCompactedAt;
      smallestFirstSummaryIdx = idx;
      smallestSecondSummaryIdx = idx + 1;
    }
  }

  const firstSummary = summaries[smallestFirstSummaryIdx];
  assertAtBuildtime(firstSummary !== undefined);

  const secondSummary = summaries[smallestSecondSummaryIdx];
  assertAtBuildtime(secondSummary !== undefined);

  const compactPrompt = getMergeSummariesPrompt({
    targetCharLen: maxCharCountPerSummary,
    summaries: markdownFence(
      "json",
      stringify(
        [firstSummary, secondSummary].map(({ compacted }) => compacted),
        { space: 0 },
      ),
    ),
  });

  const generateTextResult = await tryCatchAsync(
    aiDeps.generateText({
      model: getLanguageModel(getState().config.model),
      messages: [{ content: compactPrompt, role: "user" }],
      stopWhen: aiDeps.isLoopFinished(),
      abortSignal,
      timeout: timeoutSettings,
      providerOptions: getProviderOptions(),
      maxOutputTokens: maxTokenCountPerSummary,
    }),
  );

  if (!generateTextResult.ok) {
    if (!isAbortError(generateTextResult.error)) {
      print.error(getMessageFromError(generateTextResult.error));
    }
    return summaries;
  }

  const { usage, text } = generateTextResult.value;
  appendModelUsage(usage);

  const mergedSummary: ModelSummary = {
    compacted: text,
    compactedAt: Date.now(),
    tokens: orApproxTokens(usage.outputTokens, text),
  };

  return summaries
    .slice(0, smallestFirstSummaryIdx)
    .concat(mergedSummary)
    .concat(summaries.slice(smallestSecondSummaryIdx + 1));
}

export async function getConversationSummary({
  messageChunk,
  abortSignal,
}: {
  messageChunk: string[];
  abortSignal: AbortSignal;
}) {
  const compactPrompt = getConversationSummaryPrompt({
    targetCharLen: maxCharCountPerSummary,
    conversation: markdownFence("json", messageChunk.join("\n")),
  });

  const generateTextResult = await tryCatchAsync(
    aiDeps.generateText({
      model: getLanguageModel(getState().config.model),
      messages: [{ content: compactPrompt, role: "user" }],
      stopWhen: aiDeps.isLoopFinished(),
      abortSignal,
      timeout: timeoutSettings,
      providerOptions: getProviderOptions(),
      maxOutputTokens: maxTokenCountPerSummary,
    }),
  );

  if (!generateTextResult.ok) {
    if (!isAbortError(generateTextResult.error)) {
      print.error(getMessageFromError(generateTextResult.error));
    }
    return null;
  }

  const { usage, text } = generateTextResult.value;
  appendModelUsage(usage);

  const summary: ModelSummary = {
    compacted: text,
    compactedAt: Date.now(),
    tokens: orApproxTokens(usage.outputTokens, text),
  };
  return summary;
}

interface CompactionResult {
  messages: ModelMessage[];
  summaries: ModelSummary[];
}

export async function compactConversation({
  messages,
  summaries,
  abortSignal,
}: {
  messages: ModelMessage[];
  summaries: ModelSummary[];
  abortSignal: AbortSignal;
}): Promise<CompactionResult | null> {
  const unsummarizedMessages = messages.slice(summaries.length);

  const lastUserMessageIndex = unsummarizedMessages.findLastIndex(
    (message) => message.role === "user",
  );
  const messagesToCompact = unsummarizedMessages.slice(
    0,
    Math.max(0, lastUserMessageIndex),
  );

  const chunks = splitMessagesToCompact(messagesToCompact);
  if (chunks.length === 0) return null;

  print.info("Compacting" + getUnicodeChar("…"));

  let workingSummaries = summaries;
  let summarizedMessageCount = 0;

  for (const chunk of chunks) {
    const summary = await getConversationSummary({
      messageChunk: chunk,
      abortSignal,
    });
    if (summary === null) break;

    workingSummaries = await getMergedSummaries({
      summaries: [...workingSummaries, summary],
      abortSignal,
    });
    summarizedMessageCount += chunk.length;
  }

  if (summarizedMessageCount === 0) return null;

  const remainingMessages = unsummarizedMessages.slice(summarizedMessageCount);
  return {
    summaries: workingSummaries,
    messages: [
      ...workingSummaries.map(({ compacted }) => ({
        content: compacted,
        role: "assistant",
      })),
      ...remainingMessages,
    ],
  };
}

async function applyCompaction({ messages, summaries }: CompactionResult) {
  await syncSessionFile({ messages, summaries });

  const remainingMessagesStr = stringify(messages.slice(summaries.length), {
    replacer: removeMediaReplacer,
    space: 0,
  });
  const summaryTokens = summaries.reduce(
    (accum, { tokens }) => accum + tokens,
    0,
  );
  const summaryCharLength = summaries.reduce(
    (accum, { compacted }) => accum + compacted.length,
    0,
  );

  actions.usage.setRequestInputTokens(
    summaryTokens +
      strToApproxTokens(remainingMessagesStr) +
      getRequestInputOverheadTokensApprox(),
  );
  actions.usage.setRequestInputTokensCharLength(
    summaryCharLength +
      remainingMessagesStr.length +
      getRequestInputOverheadStr().length,
  );
  actions.usage.setRequestInputTokensStale(false);
}

export async function maybeCompact({ userInput = "" }: { userInput?: string }) {
  const abortController = getState().abortControllers.apiStream;
  assertAtBuildtime(abortController !== null);
  if (abortController.signal.aborted) return;

  const nextInputTokens =
    resolveRequestInputTokens() + strToApproxTokens(userInput);
  if (nextInputTokens / getDefaultedContextWindow() <= compactTriggerRatio) {
    return;
  }

  const compacted = await compactConversation({
    messages: getState().conversation.messages,
    summaries: getState().conversation.summaries,
    abortSignal: abortController.signal,
  });
  if (compacted !== null) await applyCompaction(compacted);
}

// TODO: avoid splitting tool calls and tool results
export function splitMessagesToCompact(messagesToCompact: ModelMessage[]) {
  const emptyCompactPrompt = getConversationSummaryPrompt({
    targetCharLen: maxCharCountPerSummary,
    conversation: markdownFence("json", ""),
  });
  const availableTokensToCompact = Math.max(
    0,
    getDefaultedContextWindow() -
      strToApproxTokens(emptyCompactPrompt) -
      maxTokenCountPerSummary,
  );

  const chunks: string[][] = [];
  let currChunk: string[] = [];
  let tokenCount = 0;

  for (const message of messagesToCompact) {
    const messageStr = stringify(message, {
      replacer: removeMediaReplacer,
      space: 0,
    });
    const messageTokens = strToApproxTokens(messageStr);

    if (
      tokenCount + messageTokens > availableTokensToCompact &&
      currChunk.length > 0
    ) {
      chunks.push(currChunk);
      currChunk = [];
      tokenCount = 0;
    }

    currChunk.push(messageStr);
    tokenCount += messageTokens;
  }

  if (currChunk.length > 0) {
    chunks.push(currChunk);
  }

  return chunks;
}

export async function resolveInterruptWithEditorContent() {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);

  actions.abortControllers.setInterruptWithEditorContent(new AbortController());
  const abortController =
    getState().abortControllers.interruptWithEditorContent;
  assertAtBuildtime(abortController !== null);
  print.warning("You have queued messages!");
  const continueResult = await tryCatchAsync(
    rl.question(
      `Edit (${stringify(getState().config.keymaps.edit, { space: 0 })}), c(lear), or <CR> to continue: `,
      {
        signal: abortController.signal,
      },
    ),
  );
  actions.abortControllers.setInterruptWithEditorContent(null);

  if (!continueResult.ok) {
    if (isAbortError(continueResult.error)) return;
    print.error(getMessageFromError(continueResult.error));
    return;
  }

  if (/^c(lear)?$/i.exec(continueResult.value) !== null) {
    actions.terminal.setEditorInputValue(null);
  }
}

Object.defineProperties(mutedStdout, {
  columns: {
    get: () => stdout.columns,
    enumerable: true,
    configurable: true,
  },
  rows: {
    get: () => stdout.rows,
    enumerable: true,
    configurable: true,
  },
});

export function initReadline() {
  const rl = readline.createInterface({
    input: stdin,
    output: mutedStdout,
    terminal: true,
  });
  actions.terminal.setRl(rl);

  initKeypress(rl);
  initSigInt(rl);
}

function filterIfLength(str: string) {
  return str.length > 0;
}

export async function parseInputFromEditor() {
  const editorInputValue = getState().terminal.editorInputValue;
  assertAtBuildtime(editorInputValue !== null);
  const splitByDelimiterEditorInputValue = editorInputValue
    .split(getState().config.messageQueueDelimiter)
    .filter(filterIfLength);

  const splitByCommandEditorInputValue =
    splitByDelimiterEditorInputValue.flatMap((editorChunk) => {
      const lineElements = editorChunk.split(/(?<=\n)/);

      const smallerChunks: string[] = [];
      let tempBuffer: string[] = [];

      for (const lineElement of lineElements) {
        if (
          shouldResolveSlashCommand(lineElement, { forceKnownCommand: true })
        ) {
          if (tempBuffer.length > 0) {
            smallerChunks.push(tempBuffer.join(""));
            tempBuffer = [];
          }

          smallerChunks.push(lineElement);
        } else {
          tempBuffer.push(lineElement);
        }
      }
      if (tempBuffer.length > 0) smallerChunks.push(tempBuffer.join(""));

      return smallerChunks.filter(filterIfLength);
    });

  const [firstMessage, ...rest] = splitByCommandEditorInputValue;

  if (firstMessage === undefined) {
    actions.terminal.setEditorInputValue(null);
    return null;
  }

  if (rest.length === 0) {
    actions.terminal.setEditorInputValue(null);
  } else {
    actions.terminal.setEditorInputValue(
      rest.join(getState().config.messageQueueDelimiter),
    );
  }

  await syncSessionFile({
    transcript: getAppendedTranscript({
      message: firstMessage,
      role: "user",
      timestamp: Date.now(),
    }),
  });
  return firstMessage;
}

export async function pollUntilNonBlockingProcessClosed() {
  while (getState().terminal.isNonBlockingProcessOngoing) {
    await sleep(100);
  }
}

async function resolveEditorInput() {
  const editorInput = await parseInputFromEditor();
  if (
    editorInput !== null &&
    shouldResolveSlashCommand(editorInput, { forceKnownCommand: true })
  ) {
    return await resolveSlashCommand(editorInput);
  }

  return editorInput;
}

async function resolveReadlineQuestion({
  isFirstInput,
}: {
  isFirstInput: boolean;
}) {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);

  if (!isFirstInput) {
    printNewline();
  }
  fencePrint("Input", { color: "yellow" });
  actions.terminal.resetStdout();

  actions.abortControllers.setQuestion(new AbortController());
  const abortController = getState().abortControllers.question;
  assertAtBuildtime(abortController !== null);
  const questionResult = tryCatchAsync(
    rl.question(getState().config.promptPrefix, {
      signal: abortController.signal,
    }),
  );
  const inputResult = await questionResult;
  actions.abortControllers.setQuestion(null);

  if (!inputResult.ok) {
    return await resolveFailedQuestion({
      error: inputResult.error,
      abortController,
    });
  }

  actions.terminal.appendStdoutTail(
    `${getState().config.promptPrefix}${inputResult.value}\n`,
  );
  await syncSessionFile({
    transcript: getAppendedTranscript({
      message: inputResult.value,
      role: "user",
      timestamp: Date.now(),
    }),
  });

  return inputResult.value;
}

type ReadlineAnswerOrMail =
  { type: "input"; value: string | null } | { type: "mail"; value: string };

async function resolveReadlineAnswerOrMail({
  isFirstInput,
}: {
  isFirstInput: boolean;
}): Promise<ReadlineAnswerOrMail> {
  const sessionId = getState().session.sessionId;
  const answerWinner = resolveReadlineQuestion({ isFirstInput }).then(
    (value) => ({
      type: "input" as const,
      value,
    }),
  );

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    const mailWait = waitForMail(sessionId);
    const mailWinner = mailWait.promise.then((value) => ({
      type: "mail" as const,
      value,
    }));
    const winner = await Promise.race([answerWinner, mailWinner]);
    mailWait.stop();

    if (winner.type === "input") return winner;
    if (winner.value === "storageFailed") return await answerWinner;

    const { rl, isNonBlockingProcessOngoing } = getState().terminal;
    if (isNonBlockingProcessOngoing) continue;
    if (rl !== null && rl.line.length > 0) continue;

    // mail won the race; releasing the pending question first ends the prompt
    // line so the batch starts on a fresh one, and lets the next prompt be
    // asked, while the mail reason keeps the release quiet instead of asking
    // to exit
    cancelPendingQuestionForMail();
    const mailTurn = stageMail(winner.value);
    return { type: "mail" as const, value: mailTurn };
  }
}

export async function resolveNextInput({
  isFirstInput,
}: {
  isFirstInput: boolean;
}) {
  actions.terminal.setPendingInboxMailId(null);

  if (getState().terminal.editorInputValue !== null) {
    return await resolveEditorInput();
  }

  const resolved = await resolveReadlineAnswerOrMail({ isFirstInput });
  if (resolved.type === "mail") return resolved.value;

  const rawInput = resolved.value;
  if (rawInput === null) {
    return null;
  }

  if (shouldResolveSlashCommand(rawInput, { forceKnownCommand: false })) {
    return await resolveSlashCommand(rawInput);
  }

  if (shouldExecuteUserInput(rawInput)) {
    await executeUserInput(rawInput);
    return null;
  }

  return rawInput.trim();
}

async function resolveFailedQuestion({
  error,
  abortController,
}: {
  error: unknown;
  abortController: AbortController;
}) {
  if (isReadlineClosedError(error)) {
    await exitSession();
  }

  if (isQuestionCancelledForMail(abortController)) return null;

  if (isQuestionCancelledForEditor(abortController)) {
    return await resolveEditorInput();
  }

  if (isQuestionCancelledForSigInt(abortController)) {
    await resolveExitConfirmation();
  } else {
    print.error(getMessageFromError(error));
  }

  return null;
}

export async function executeUserInput(rawInput: string) {
  actions.terminal.setIsExecutingUserInput(true);
  const abortController = new AbortController();
  actions.abortControllers.setExecuteUserInput(abortController);

  const userInput = rawInput.trim().slice(1);
  print.plain(
    `${wrapInColor(bold("$"), "blue")}${wrapInColor(` ${userInput}`, "grey")}`,
  );
  try {
    const spawnResult = await tryCatchAsync(
      runUserInput(userInput, abortController.signal),
    );
    if (!spawnResult.ok) {
      if (isAbortError(spawnResult.error)) return;

      print.error(
        `Error while executing the user input. Error: ${getMessageFromError(spawnResult.error)}`,
      );
      return;
    }
  } finally {
    actions.abortControllers.setExecuteUserInput(null);
    actions.terminal.setIsExecutingUserInput(false);
  }
}

async function runUserInput(userInput: string, signal: AbortSignal) {
  const { rl } = getState().terminal;
  // Pause readline so it cannot compete with the inherited shell for terminal input.
  if (rl !== null) rl.pause();

  try {
    const userShell = processDeps.env.get("SHELL") ?? "/bin/sh";
    // Disable zsh job control; otherwise it can background the parent, which suspends on its next terminal read.
    const userShellArgs = userShell.endsWith("zsh")
      ? ["-i", "+m", "-c", userInput]
      : ["-i", "-c", userInput];
    const userProcess = childProcessDeps.spawn(userShell, userShellArgs, {
      stdio: "inherit",
      signal,
    });
    await once(userProcess, "exit");
  } finally {
    if (rl !== null) rl.resume();
  }
}

export function shouldExecuteUserInput(rawInput: string | null): boolean {
  if (rawInput === null) return false;
  return rawInput.trim().at(0) === "!";
}

async function exitSession({ isTyped = false }: SpacingOpts = {}) {
  stopLoadingState();
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);
  rl.close();
  streamingSupportedWithSpacing(isTyped, () => printSessionStartDate());
  const closeErrors = await getState().mcp.close();
  for (const { clientName, error } of closeErrors) {
    print.error(
      `Failed to close the \`${clientName}\` mcp server while exiting. Error: ${getMessageFromError(error, { forceSingleLine: true })}`,
    );
  }
  process.exit(0);
}

async function resolveExitConfirmation() {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);

  actions.abortControllers.setQuestion(new AbortController());
  const abortController = getState().abortControllers.question;
  assertAtBuildtime(abortController !== null);
  const exitResult = await tryCatchAsync(
    rl.question("y(es) or <C-c> to exit: ", {
      signal: abortController.signal,
    }),
  );
  actions.abortControllers.setQuestion(null);

  if (!exitResult.ok) {
    if (isQuestionCancelledForMail(abortController)) return;

    if (
      isAbortError(exitResult.error) ||
      isReadlineClosedError(exitResult.error)
    ) {
      await exitSession({ isTyped: true });
    }

    print.error(getMessageFromError(exitResult.error));
    return;
  }

  if (/^y(es)?$/i.exec(exitResult.value) !== null) {
    actions.terminal.appendStdoutTail(
      `${getState().config.promptPrefix}${exitResult.value}\n`,
    );

    await exitSession({ isTyped: true });
  }

  return;
}
