import { join, dirname, resolve } from "node:path";
import readline from "node:readline/promises";
import { once } from "node:events";
import { stdin, stdout } from "node:process";
import { z } from "zod";
import {
  assertAtBuildtime,
  isAbortError,
  tryCatchAsync,
  getMessageFromError,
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
  wrapInColor,
} from "./utils.ts";
import { purgeExpiredMail } from "./mail.ts";
import { waitForMail } from "./inbox.ts";
import { actions, getState, type ContextEntry, type Skill } from "./state.ts";
import { childProcessDeps, fsDeps, processDeps } from "./deps.ts";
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
  print,
  createParallelPerformanceLogger,
  printNewline,
  stopLoadingState,
  printSessionStartDate,
  streamingSupportedWithSpacing,
  createFencePrint,
} from "./printing.ts";
import type {
  ParallelPerformanceLogger,
  LogIdToLabel,
  SpacingOpts,
} from "./printing.ts";
import {
  initSessionFile,
  deleteExpiredSessionFiles,
  deleteExpiredWebpageFiles,
  listSessionFiles,
} from "./session.ts";
import { appendConversation } from "./conversation.ts";
import { initStateFromConfig, initStateFirst } from "./config.ts";
import { initMcpState, getMcpLogIdToLabel } from "./mcp.ts";
import {
  syncInitialModelUsageForLimitWindow,
  getPrettyTokenUsage,
} from "./usage.ts";
import { getPrettyContextWindowUsage } from "./tokens.ts";
import {
  contextFileSkillNamePrefix,
  shouldResolveSlashCommand,
  getAvailableSlashCommands,
  mutedStdout,
  initSigInt,
  createCommands,
  cancelPendingQuestionForMail,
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

  await appendConversation({
    messages: [],
    transcript: [
      { message: firstMessage, role: "user", timestamp: Date.now() },
    ],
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
  await appendConversation({
    messages: [],
    transcript: [
      { message: inputResult.value, role: "user", timestamp: Date.now() },
    ],
  });

  return inputResult.value;
}

type ReadlineAnswerOrMail =
  { type: "input"; value: string | null } | { type: "mail" };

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
    const mailWinner = mailWait.promise.then((outcome) => ({
      type: "mail" as const,
      outcome,
    }));
    const winner = await Promise.race([answerWinner, mailWinner]);
    mailWait.stop();

    if (winner.type === "input") return winner;
    if (winner.outcome === "storageFailed") return await answerWinner;

    const { rl, isNonBlockingProcessOngoing } = getState().terminal;
    if (isNonBlockingProcessOngoing) continue;
    if (rl !== null && rl.line.length > 0) continue;

    // mail won the race; releasing the pending question first ends the prompt
    // line so the wake turn starts on a fresh one, and lets the next prompt be
    // asked, while the mail reason keeps the release quiet instead of asking
    // to exit
    cancelPendingQuestionForMail();
    return { type: "mail" as const };
  }
}

export type NextInput =
  { type: "input"; value: string } | { type: "wake" } | { type: "none" };

export async function resolveNextInput({
  isFirstInput,
}: {
  isFirstInput: boolean;
}): Promise<NextInput> {
  if (getState().terminal.editorInputValue !== null) {
    return toInputOutcome(await resolveEditorInput());
  }

  const resolved = await resolveReadlineAnswerOrMail({ isFirstInput });
  if (resolved.type === "mail") return { type: "wake" };

  const rawInput = resolved.value;
  if (rawInput === null) {
    return { type: "none" };
  }

  if (shouldResolveSlashCommand(rawInput, { forceKnownCommand: false })) {
    return toInputOutcome(await resolveSlashCommand(rawInput));
  }

  if (shouldExecuteUserInput(rawInput)) {
    await executeUserInput(rawInput);
    return { type: "none" };
  }

  return { type: "input", value: rawInput.trim() };
}

function toInputOutcome(value: string | null): NextInput {
  if (value === null) return { type: "none" };
  return { type: "input", value };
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
