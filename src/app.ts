import { join, dirname, matchesGlob, resolve } from "node:path";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { PassThrough } from "node:stream";
import { z } from "zod";
import {
  isAbortError,
  tryCatchAsync,
  getMessageFromError,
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
import { assertAtBuildtime, assertAtRuntime } from "./asserts.ts";
import { purgeExpiredMail } from "./mail.ts";
import { waitForMail } from "./inbox.ts";
import { actions, getState, type ContextEntry, type Skill } from "./state.ts";
import { execaDeps, fsDeps, processDeps } from "./deps.ts";
import {
  getDebugLogDir,
  getTempFilePath,
  getGlobalAgentSkillDir,
  getGlobalContextDir,
  getGlobalSkillDir,
  getLocalAgentSkillDir,
  getLocalSkillDir,
  expandGlobPattern,
} from "./paths.ts";
import {
  print,
  finishInitializingLoadingState,
  startInitializingLoadingState,
  printNewline,
  createFencePrint,
  printPromptFence,
  erasePromptFence,
} from "./printing.ts";
import { exit } from "./exit.ts";
import { deleteExpiredSessionHistory, listSavedSessions } from "./storage.ts";
import { appendConversation } from "./conversation.ts";
import { initStateFromConfig, initStateFirst } from "./config.ts";
import { initEditorPane, reconcileEditorPane } from "./editorPane.ts";
import { initMcpState } from "./mcp.ts";
import {
  syncInitialModelUsageForSpendWindow,
  getPrettyTokenUsage,
} from "./usage.ts";
import { getPrettyContextWindowUsage } from "./tokens.ts";
import { deleteExpiredWebpageFiles } from "./tools.ts";
import {
  contextFileSkillNamePrefix,
  shouldResolveSlashCommand,
  getAvailableSlashCommands,
  mutedStdout,
  initSigInt,
  initSigTstp,
  createCommands,
  cancelPendingQuestionForMail,
  isQuestionCancelledForEditor,
  isQuestionCancelledForMail,
  isQuestionCancelledForSigInt,
} from "./commands.ts";
import { cancelDing } from "./ding.ts";

export const fencePrint = createFencePrint({
  sessionInfoSegments: [
    () => getPrettyApiDuration(),
    () => getPrettyTokenUsage(),
    () => getPrettyContextWindowUsage(),
  ],
});

const commands = createCommands({
  reloadState: () => initStateRepeatable({ argv: processDeps.argv() }),
  onExitRequested: () => exit({ code: 0, isTyped: false }),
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

async function addContextEntry({
  filePath,
  entries,
  seenFilePaths,
  isExcluded,
}: {
  filePath: string;
  entries: ContextEntry[];
  seenFilePaths: Set<string>;
  isExcluded: (filePath: string) => boolean;
}) {
  const resolvedFilePath = resolve(processDeps.cwd(), filePath);
  if (seenFilePaths.has(resolvedFilePath)) return;
  if (isExcluded(resolvedFilePath)) return;
  const readResult = await tryCatchAsync(fsDeps.readFile(filePath, "utf8"));
  if (!readResult.ok) {
    actions.content.appendConfigWarningMessage(
      `Failed to read the agent file at \`${filePath}\`, ignoring. Error: ${getMessageFromError(readResult.error, { forceSingleLine: true })}`,
    );
    return;
  }
  seenFilePaths.add(resolvedFilePath);
  entries.push({ filePath, content: readResult.value });
}

export async function getContextEntries() {
  const { include, exclude } = getState().config.contextFileGlobs;
  const excludePatterns = exclude.map(expandGlobPattern);
  const isExcluded = (filePath: string) =>
    excludePatterns.some((pattern) => matchesGlob(filePath, pattern));

  const entries: ContextEntry[] = [];
  const seenFilePaths = new Set<string>();

  for (const includePattern of include) {
    const globResult = await tryCatchAsync(
      fsDeps.glob(expandGlobPattern(includePattern)),
    );
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the context files for the glob \`${includePattern}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    if (globResult.value.length === 0) {
      actions.content.appendConfigWarningMessage(
        `The context file glob \`${includePattern}\` matched no files`,
      );
      continue;
    }
    for (const filePath of globResult.value) {
      await addContextEntry({ filePath, entries, seenFilePaths, isExcluded });
    }
  }

  const agentFileDirs: string[] = [processDeps.cwd(), getGlobalContextDir()];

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
    await addContextEntry({ filePath, entries, seenFilePaths, isExcluded });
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
  const { include, exclude } = getState().config.skillGlobs;
  const skillExcludePatterns = exclude.map(expandGlobPattern);
  const contextExcludePatterns =
    getState().config.contextFileGlobs.exclude.map(expandGlobPattern);
  const isExcluded = (filePath: string) =>
    skillExcludePatterns.some((pattern) => matchesGlob(filePath, pattern));
  const isContextFileExcluded = (filePath: string) =>
    contextExcludePatterns.some((pattern) => matchesGlob(filePath, pattern));
  const contextFilePaths = new Set(
    getState().content.contextEntries.map((entry) =>
      resolve(processDeps.cwd(), entry.filePath),
    ),
  );
  const skills: Skill[] = [];
  const skillPaths: string[] = [];

  for (const includePattern of include) {
    const globResult = await tryCatchAsync(
      fsDeps.glob(expandGlobPattern(includePattern)),
    );
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the skill files for the glob \`${includePattern}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    if (globResult.value.length === 0) {
      actions.content.appendConfigWarningMessage(
        `The skill glob \`${includePattern}\` matched no files`,
      );
      continue;
    }
    skillPaths.push(...globResult.value);
  }

  const skillGrandparentDirs = [
    getLocalSkillDir(),
    getLocalAgentSkillDir(),
    getGlobalSkillDir(),
    getGlobalAgentSkillDir(),
  ];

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
    if (isExcluded(skillPath)) continue;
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
    const resolvedAgentFilePath = resolve(processDeps.cwd(), agentFilePath);
    if (isExcluded(resolvedAgentFilePath)) continue;
    if (isContextFileExcluded(resolvedAgentFilePath)) continue;
    if (contextFilePaths.has(resolvedAgentFilePath)) continue;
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

export async function initStateFromFs() {
  syncInitialModelUsageForSpendWindow();
  const oneDay = 1_000 * 60 * 60 * 24;
  deleteExpiredSessionHistory(getState().session.startedAt - oneDay);
  actions.session.setSavedSessions(listSavedSessions() ?? []);

  const contextEntries = await getContextEntries();
  actions.content.setContextEntries(contextEntries);
  actions.content.setContextStr(getContextFilesStr(contextEntries));

  const skills = await getSkills();
  actions.content.setSkills(skills);
  actions.content.setAvailableSkillsStr(getSkillsStr(skills));

  const slashCommands = await getAvailableSlashCommands();
  actions.content.setSlashCommands(slashCommands);
}

export async function initStateRepeatable({ argv }: { argv: string[] }) {
  const { globalConfig, localConfig, cliConfig } = await initStateFirst({
    argv,
  });
  initStateFromConfig({ globalConfig, localConfig, cliConfig });

  const startTime = startInitializingLoadingState();

  await Promise.all([
    initMcpState(),
    initStateFromFs(),
    initBatAvailable(),
    reconcileEditorPane(),
  ]);

  finishInitializingLoadingState(startTime);
}

export async function initBatAvailable() {
  const batResult = await tryCatchAsync(execaDeps.execa("bat", ["--version"]));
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
  argv,
  onEditorReady,
}: {
  argv: string[];
  onEditorReady?: () => void;
}) {
  const { globalConfig, localConfig, cliConfig } = await initStateFirst({
    argv,
  });
  const debugLogPath = join(getDebugLogDir(), `debug-${getShortId()}.log`);
  actions.debug.setLogPath(debugLogPath);

  initStateFromConfig({ globalConfig, localConfig, cliConfig });

  const startTime = startInitializingLoadingState();

  purgeExpiredMail();
  initTempFilePaths();
  await initEditorPane();
  onEditorReady?.();

  await Promise.all([
    initMcpState(),
    initStateFromFs(),
    deleteExpiredWebpageFiles(),
    initBatAvailable(),
  ]);

  finishInitializingLoadingState(startTime);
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

export function createGatedStdinInput(source: NodeJS.ReadableStream) {
  const gatedStdin = new PassThrough();
  source.on("data", (chunk: Buffer) => {
    if (getState().terminal.isStdinGateClosed) return;
    gatedStdin.write(chunk);
  });
  return gatedStdin;
}

export function createReadline(source: NodeJS.ReadableStream) {
  return readline.createInterface({
    input: createGatedStdinInput(source),
    output: mutedStdout,
    terminal: true,
    prompt: "",
  });
}

export function initReadline() {
  const rl = createReadline(stdin);
  actions.terminal.setRl(rl);

  initKeypress(rl);
  initSigInt(rl);
  initSigTstp(rl);
}

function filterIfNotBlank(str: string) {
  return str.trim().length > 0;
}

function splitOnMessageQueueDelimiter(
  editorInputValue: string,
  messageQueueDelimiter: string,
) {
  const chunks: string[] = [];
  let chunk = "";

  for (const line of editorInputValue.split(/(?<=\n)/)) {
    if (line.trim() === messageQueueDelimiter) {
      chunks.push(chunk);
      chunk = "";
    } else {
      chunk += line;
    }
  }
  chunks.push(chunk);

  return chunks.filter(filterIfNotBlank);
}

export function parseInputFromEditor() {
  const editorInputValue = getState().terminal.editorInputValue;
  assertAtBuildtime(editorInputValue !== null);
  const editorChunks = splitOnMessageQueueDelimiter(
    editorInputValue,
    getState().config.messageQueueDelimiter,
  );

  const splitByCommandEditorInputValue = editorChunks.flatMap((editorChunk) => {
    const lineElements = editorChunk.split(/(?<=\n)/);

    const smallerChunks: string[] = [];
    let tempBuffer: string[] = [];

    for (const lineElement of lineElements) {
      if (shouldResolveSlashCommand(lineElement, { forceKnownCommand: true })) {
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

    return smallerChunks.filter(filterIfNotBlank);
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
      rest.join(`${getState().config.messageQueueDelimiter}\n`),
    );
  }

  if (!shouldExecuteUserInput(firstMessage)) {
    appendConversation({
      messages: [],
      transcript: [
        { message: firstMessage, role: "user", timestamp: Date.now() },
      ],
    });
  }
  return firstMessage;
}

export async function pollUntilNonBlockingProcessClosed() {
  while (getState().terminal.isNonBlockingProcessOngoing) {
    await sleep(100);
  }
}

async function resolveEditorInput() {
  const editorInput = parseInputFromEditor();
  if (
    editorInput !== null &&
    shouldResolveSlashCommand(editorInput, { forceKnownCommand: true })
  ) {
    return await resolveSlashCommand(editorInput);
  }

  if (editorInput !== null && shouldExecuteUserInput(editorInput)) {
    await executeUserInput(editorInput);
    return null;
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
  printPromptFence();
  actions.terminal.resetStdout();

  actions.abortControllers.setQuestion(new AbortController());
  const abortController = getState().abortControllers.question;
  assertAtBuildtime(abortController !== null);
  actions.terminal.setIsAwaitingMessage(true);
  const questionResult = tryCatchAsync(
    rl.question(getState().config.promptPrefix, {
      signal: abortController.signal,
    }),
  );
  const inputResult = await questionResult;
  actions.terminal.setIsAwaitingMessage(false);
  actions.abortControllers.setQuestion(null);

  if (inputResult.ok) actions.terminal.setCanErasePromptFence(false);

  if (!inputResult.ok) {
    return await resolveFailedQuestion({
      error: inputResult.error,
      abortController,
    });
  }

  actions.terminal.appendStdoutTail(
    `${getState().config.promptPrefix}${inputResult.value}\n`,
  );
  appendConversation({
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
    const mailWait = waitForMail({ sessionId, idleTimeoutMs: null });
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
    erasePromptFence();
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
    await exit({ code: 0, isTyped: false });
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
  cancelDing();

  actions.terminal.setIsExecutingUserInput(true);
  const abortController = new AbortController();
  actions.abortControllers.setExecuteUserInput(abortController);

  const userInput = rawInput.trim().slice(1);
  print.plain(
    `${wrapInColor(bold("$"), "blue")}${wrapInColor(` ${userInput}`, "grey")}`,
  );
  try {
    const userInputError = await runUserInput(
      userInput,
      abortController.signal,
    );
    if (userInputError !== null) {
      print.error(
        `Error while executing the user input. Error: ${userInputError}`,
      );
    }
  } finally {
    actions.abortControllers.setExecuteUserInput(null);
    actions.terminal.setIsExecutingUserInput(false);
  }
}

async function runUserInput(userInput: string, signal: AbortSignal) {
  // Close the gate so keys typed while the inherited shell owns the terminal are discarded.
  actions.terminal.closeStdinGate();
  processDeps.stdin.pause();

  try {
    const userShell = processDeps.env.get("SHELL") ?? "/bin/sh";
    // Disable zsh job control; otherwise it can background the parent, which suspends on its next terminal read.
    const userShellArgs = userShell.endsWith("zsh")
      ? ["-i", "+m", "-c", userInput]
      : ["-i", "-c", userInput];
    const shellResult = await execaDeps.execa(userShell, userShellArgs, {
      stdio: "inherit",
      cancelSignal: signal,
      reject: false,
    });
    if (shellResult.isCanceled) return null;
    if (shellResult.failed && shellResult.exitCode === undefined) {
      return getMessageFromError(shellResult);
    }
    return null;
  } finally {
    actions.terminal.openStdinGate();
    processDeps.stdin.resume();
  }
}

export function shouldExecuteUserInput(rawInput: string | null): boolean {
  if (rawInput === null) return false;
  const trimmedInput = rawInput.trim();
  if (trimmedInput.includes("\n")) return false;
  return trimmedInput.at(0) === "!";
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
      await exit({ code: 0, isTyped: true });
    }

    print.error(getMessageFromError(exitResult.error));
    return;
  }

  if (/^y(es)?$/i.exec(exitResult.value) !== null) {
    actions.terminal.appendStdoutTail(
      `${getState().config.promptPrefix}${exitResult.value}\n`,
    );

    await exit({ code: 0, isTyped: true });
  }

  return;
}
