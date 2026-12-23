import os from "node:os";
import { basename, extname, join, matchesGlob, resolve } from "node:path";
import readline from "node:readline/promises";
import { once } from "node:events";
import { emitKeypressEvents } from "node:readline";
import { stdin, stdout } from "node:process";
import { Writable } from "node:stream";
import { type AssistantContent, type Tool } from "ai";
import {
  isAbortError,
  tryCatchAsync,
  getMessageFromError,
  markdownFence,
  normalizeNewline,
  shellQuote,
  stringify,
  isExisty,
  wrapInColor,
  getPrettyMoney,
  isNullish,
  getPrettyDate,
  getTimeAgo,
  type Option,
  bold,
} from "./utils.ts";
import { assertAtBuildtime } from "./asserts.ts";
import { listSubagents } from "./subagents.ts";
import { listProcesses } from "./supervisor.ts";
import {
  actions,
  getState,
  isApiStreamOngoing,
  isQuestionPending,
  shouldOpenEditorOnType,
  type Skill,
  type SlashCommand,
} from "./state.ts";
import { aiDeps, execaDeps, fsDeps, processDeps } from "./deps.ts";
import {
  getGlobalAgentSlashCommandDir,
  getGlobalConfigPath,
  getGlobalSlashCommandDir,
  getLocalAgentSlashCommandDir,
  getLocalConfigPath,
  getLocalSlashCommandDir,
  expandGlobPattern,
} from "./paths.ts";
import {
  getUsageMoneyForModel,
  sumUsageTokens,
  getSpendWindowCost,
  isSpendTrackingDisabled,
} from "./usage.ts";
import {
  truncateExactLine,
  print,
  printNewline,
  successWithSpacing,
  errorWithSpacing,
  wrapInFence,
  streamingSupportedWithSpacing,
  wrapToOpenNonBlockingProcess,
  createTempFile,
  markdownBatFlags,
  baseBatFlags,
  execGitDiff,
  getUnicodeChar,
} from "./printing.ts";
import type { SpacingOpts } from "./printing.ts";
import { appendConversation } from "./conversation.ts";
import { forkSession, listSessions, startNewSession } from "./sessions.ts";
import { exit } from "./exit.ts";
import { listSessionHistoriesWithPreviews } from "./storage.ts";
import {
  printMissingConfigWarnings,
  resetConfigMessages,
  getTranscriptionProvider,
  initLocalConfig,
  initGlobalConfig,
  getAllPrettyConfig,
} from "./config.ts";
import { harnessTools } from "./tools.ts";
import { openEditorInPane } from "./editorPane.ts";
import {
  printLargeContextOverheadWarning,
  getApproxRequestInputTokens,
  getRequestInputCharLength,
  getPrettyTokensByArea,
  getTokensByArea,
  getPrettyContextWindowUsage,
  formatTokenCountAside,
  formatTokenRangeAside,
} from "./tokens.ts";
import { isSameKey, type Key } from "./schemas.ts";
import { getMcpStr, printMcps } from "./mcp.ts";
import { readSessionMail } from "./mail.ts";
import { cancelDing } from "./ding.ts";

export const contextFileSkillNamePrefix = "__lasso-context-for";

interface SlashCommandTypedContext {
  args: string;
  reloadState: () => Promise<void>;
}

interface SlashCommandKeypressContext {
  rl: readline.Interface;
  reloadState: () => Promise<void>;
}

export interface SlashCommandDescriptor {
  onTyped: (
    ctx: SlashCommandTypedContext,
  ) => string | null | Promise<string | null>;
  onKeypress?: (ctx: SlashCommandKeypressContext) => void | Promise<void>;
  opensEditor?: true;
  takesArgs?: true;
}

export const slashCommandDescriptors = {
  edit: {
    onTyped: async () => {
      const content = await wrapToOpenNonBlockingProcess(
        () => spawnAndReadEditorContent(),
        { closeStdinGate: true },
      );

      if (content !== null) {
        appendConversation({
          messages: [],
          transcript: [
            { message: content, role: "user", timestamp: Date.now() },
          ],
        });
      }
      return content;
    },
    onKeypress: async ({ rl }) => {
      await openEditor(rl, { clearReadlineLine: false, typedChar: "" });
    },
    opensEditor: true,
  },
  editpage: {
    onTyped: async () => {
      await pageEditStr({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageEditStr();
      redrawPendingQuestion(rl);
    },
  },
  history: {
    onTyped: async () => {
      await pageHistory({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageHistory();
      redrawPendingQuestion(rl);
    },
  },
  mail: {
    onTyped: async () => {
      await pageMail({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageMail();
      redrawPendingQuestion(rl);
    },
  },
  new: {
    onTyped: () => {
      newCommand();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "new");
    },
  },
  paste: {
    onTyped: async () => {
      const content = await wrapToOpenNonBlockingProcess(
        () => spawnAndReadEditorContent({ includeClipboardSuffix: true }),
        { closeStdinGate: true },
      );

      if (content !== null) {
        appendConversation({
          messages: [],
          transcript: [
            { message: content, role: "user", timestamp: Date.now() },
          ],
        });
      }
      return content;
    },
    onKeypress: async ({ rl }) => {
      const editorContent = await wrapToOpenNonBlockingProcess(
        () => spawnAndReadEditorContent({ includeClipboardSuffix: true }),
        { closeStdinGate: true },
      );

      if (editorContent === null) {
        redrawPendingQuestion(rl);
      } else {
        abortRlQuestionForEditorIfActive(editorContent);
      }
    },
    opensEditor: true,
  },
  skills: {
    onTyped: async () => {
      await pageSkills();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageSkills();
      redrawPendingQuestion(rl);
    },
  },
  context: {
    onTyped: async () => {
      await pageContext();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageContext();
      redrawPendingQuestion(rl);
    },
  },
  commands: {
    onTyped: async () => {
      await pageCommands();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageCommands();
      redrawPendingQuestion(rl);
    },
  },
  keymaps: {
    onTyped: () => {
      printKeymaps();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "keymaps");
    },
  },
  usage: {
    onTyped: () => {
      printUsage();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "usage");
    },
  },
  tokens: {
    onTyped: () => {
      printTokens();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "tokens");
    },
  },
  id: {
    onTyped: () => {
      printSessionId();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "id");
    },
  },
  fork: {
    takesArgs: true,
    onTyped: async ({ args }) => {
      if (args === "") {
        await pageSavedSessions();
        return null;
      }

      fork(args);
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "fork");
    },
  },
  config: {
    onTyped: async () => {
      const initialContentStr = getAllPrettyConfig();
      await openWithPager({
        initialContentStr,
        contentType: "markdown",
        anchor: "start",
      });
      return null;
    },
    onKeypress: async ({ rl }) => {
      const initialContentStr = getAllPrettyConfig();

      await openWithPager({
        initialContentStr,
        contentType: "markdown",
        anchor: "start",
      });
      redrawPendingQuestion(rl);
    },
  },
  reload: {
    onTyped: async ({ reloadState }) => {
      await reload(reloadState);
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "reload");
    },
  },
  initlocal: {
    onTyped: async () => {
      await initLocalConfig();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "initlocal");
    },
  },
  initglobal: {
    onTyped: async () => {
      await initGlobalConfig();
      return null;
    },
    onKeypress: ({ rl }) => {
      typeCommandIfQuestionPending(rl, "initglobal");
    },
  },
  lastresponse: {
    onTyped: async () => {
      await pageLastResponse({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageLastResponse();
      redrawPendingQuestion(rl);
    },
  },
  lastmessage: {
    onTyped: async () => {
      await pageLastMessage({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageLastMessage();
      redrawPendingQuestion(rl);
    },
  },
  repeat: {
    onTyped: () => {
      const lastUserMessage = getState().conversation.lastUserMessage;
      if (lastUserMessage === null) {
        streamingSupportedWithSpacing(true, () =>
          print.warning("No user message to repeat"),
        );
        return null;
      }
      return lastUserMessage;
    },
  },
  lastdiff: {
    onTyped: async () => {
      await pageLastDiff({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageLastDiff();
      redrawPendingQuestion(rl);
    },
  },
  summaries: {
    onTyped: async () => {
      await pageSummaries({ isTyped: true });
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageSummaries();
      redrawPendingQuestion(rl);
    },
  },
  tools: {
    onTyped: async () => {
      await pageTools();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageTools();
      redrawPendingQuestion(rl);
    },
  },
  record: {
    onTyped: async () => {
      actions.terminal.setIsRecording(true);
      const inputFromCommand = await recordAndTranscribeInput({
        isTyped: true,
      });
      actions.terminal.setIsRecording(false);

      if (inputFromCommand !== null) {
        appendConversation({
          messages: [],
          transcript: [
            { message: inputFromCommand, role: "user", timestamp: Date.now() },
          ],
        });
      }
      return inputFromCommand;
    },
    onKeypress: async ({ rl }) => {
      if (isQuestionPending()) {
        typeCommand(rl, "record");
        return;
      }

      actions.terminal.setIsRecording(true);
      const transcriptionInput = await wrapToOpenNonBlockingProcess(
        recordAndTranscribeInput,
        { closeStdinGate: false }, // rl.question needs the gate open to receive Enter and stop recording.
      );
      actions.terminal.setIsRecording(false);

      if (transcriptionInput === null) return;

      const { editorInputValue } = getState().terminal;
      if (editorInputValue === null) {
        actions.terminal.appendEditorInputValue(transcriptionInput);
      } else {
        actions.terminal.appendEditorInputValue(
          `\n${getState().config.messageQueueDelimiter}\n${transcriptionInput}`,
        );
      }
    },
  },
  mcps: {
    onTyped: () => {
      printMcps();
      return null;
    },
    onKeypress: ({ rl }) => {
      printMcps();
      redrawPendingQuestion(rl);
    },
  },
  sessions: {
    onTyped: async () => {
      await pageLiveSessions();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageLiveSessions();
      redrawPendingQuestion(rl);
    },
  },
  processes: {
    onTyped: async () => {
      await pageProcesses();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageProcesses();
      redrawPendingQuestion(rl);
    },
  },
  subagents: {
    onTyped: async () => {
      await pageSubagents();
      return null;
    },
    onKeypress: async ({ rl }) => {
      await pageSubagents();
      redrawPendingQuestion(rl);
    },
  },
  steer: {
    onTyped: () => {
      steerCommand({ isTyped: true });
      return null;
    },
    onKeypress: ({ rl }) => {
      steerCommand();
      redrawPendingQuestion(rl);
    },
  },
} satisfies Record<string, SlashCommandDescriptor>;

export type BuiltinSlashCommand = keyof typeof slashCommandDescriptors;

export const builtinSlashCommands = Object.keys(
  slashCommandDescriptors,
) as readonly BuiltinSlashCommand[];

export function getAvailableCommandsStr({
  includeTokenCount = false,
}: { includeTokenCount?: boolean } = {}) {
  const customCommandsFormatted = getState().content.slashCommands.map(
    (command) => {
      const suffix = (() => {
        if (!includeTokenCount) return "";
        return ` ${formatTokenCountAside(command.content)}`;
      })();

      return `- ${command.filePath}${suffix}`;
    },
  );
  const builtinCommandsFormatted = builtinSlashCommands.map(
    (command) => `- /${command}`,
  );
  return builtinCommandsFormatted.concat(customCommandsFormatted).join("\n");
}

const getAvailableSkills = () =>
  getState().content.skills.filter(
    (skill) => !skill.name.startsWith(contextFileSkillNamePrefix),
  );

export function getCustomSlashCommandsStr() {
  const contents = getState()
    .content.slashCommands.map(
      ({ content, filePath }) => `## ${filePath}

${normalizeNewline(content, { count: 0 })}`,
    )
    .join("\n\n");

  return `# [lasso] Slash commands:

${contents}`;
}

function splitArgs(input: string) {
  return input.split(/\s+/);
}

function hasArgs(input: string) {
  return splitArgs(input).length > 1;
}

export type PagerAnchor = "start" | "end";

export async function openWithPager({
  initialContentStr,
  contentType,
  anchor,
}: {
  initialContentStr: string;
  contentType: "diff" | "markdown";
  anchor: PagerAnchor;
}): Promise<void> {
  initialContentStr = normalizeNewline(initialContentStr, { count: 2 });
  const tempFile = getState().terminal.tempFilePaths.pager;
  const writeResult = await tryCatchAsync(
    fsDeps.writeFile(tempFile, initialContentStr),
  );
  if (!writeResult.ok) {
    print.error(
      `Failed to write to a temp file. Error: ${getMessageFromError(writeResult.error)}`,
    );
    return;
  }

  const pagerCommand = (() => {
    const lassoDefaultPagerEnvValue = processDeps.env.get("LASSO_PAGER");
    if (isExisty(lassoDefaultPagerEnvValue)) {
      return lassoDefaultPagerEnvValue
        .replace("__FILE__", tempFile)
        .replace("__ANCHOR__", anchor === "end" ? "+G" : "");
    }

    const defaultPagerEnvValue = processDeps.env.get("PAGER");
    if (isExisty(defaultPagerEnvValue)) {
      return `${defaultPagerEnvValue} ${shellQuote(tempFile)}`;
    }

    if (getState().content.batAvailable) {
      const batFlags =
        contentType === "diff"
          ? baseBatFlags()
          : baseBatFlags().concat(markdownBatFlags);
      const pagerOverride = anchor === "end" ? ` --pager "less -R +G"` : "";

      return `bat ${batFlags.join(" ")} --paging=always${pagerOverride} ${shellQuote(tempFile)}`;
    }

    return anchor === "end"
      ? `less +G ${shellQuote(tempFile)}`
      : `less ${shellQuote(tempFile)}`;
  })();

  cancelDing();

  await wrapToOpenNonBlockingProcess(
    async () => {
      const pagerResult = await execaDeps.execa(pagerCommand, {
        shell: true,
        stdio: "inherit",
        reject: false,
      });
      if (pagerResult.failed && pagerResult.exitCode === undefined) {
        print.error(
          `Error while spawning the pager: ${getMessageFromError(pagerResult)}`,
        );
      }
      await tryCatchAsync(fsDeps.unlink(tempFile));
    },
    { closeStdinGate: true },
  );
}

function getDefaultPasteCmd() {
  if (os.platform() === "darwin") return "pbpaste";
  if (os.platform() === "linux") return "xclip -selection clipboard -o";
  return "";
}

function getPrefilledEditorContent() {
  const editorInputValue = getState().terminal.editorInputValue;
  if (editorInputValue !== null) return normalizeNewline(editorInputValue);
  return "";
}

function getReadlineContent(rl: readline.Interface) {
  if (rl.line.length > 0) return rl.line;
  return "";
}

async function getEditorInitialContent(opts: {
  includeClipboardSuffix: boolean;
  typedChar: string;
}) {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);

  const prefilledEditorContent = getPrefilledEditorContent();

  const readlineContent = getReadlineContent(rl);

  let clipboardContent = "";
  if (opts.includeClipboardSuffix) {
    const pasteCmd =
      processDeps.env.get("LASSO_CLIPBOARD_PASTE") ?? getDefaultPasteCmd();

    const pasteResult = await tryCatchAsync(
      execaDeps.execa(pasteCmd, [], { shell: true }),
    );
    if (pasteResult.ok) {
      clipboardContent = pasteResult.value.stdout;
    } else {
      clipboardContent = `[Error executing ${pasteCmd}: ${getMessageFromError(pasteResult.error)}]`;
    }
  }

  return `${prefilledEditorContent}${opts.typedChar}${readlineContent}${clipboardContent}`;
}

function getEditCommand(tempFile: string) {
  const quotedTempFile = shellQuote(tempFile);

  const lassoEditEnvValue = processDeps.env.get("LASSO_EDIT");
  if (isExisty(lassoEditEnvValue)) {
    return lassoEditEnvValue.replace("__FILE__", tempFile);
  }

  const editorEnvValue = processDeps.env.get("EDITOR");
  if (isNullish(editorEnvValue) || editorEnvValue.trim() === "") {
    return `vi ${quotedTempFile}`;
  }

  if (editorEnvValue.includes("__FILE__")) {
    return editorEnvValue.replace("__FILE__", tempFile);
  }

  return `${editorEnvValue} ${quotedTempFile}`;
}

async function runEditorFullScreen(editCommand: string) {
  const editorResult = await execaDeps.execa(editCommand, {
    shell: true,
    stdio: "inherit",
    reject: false,
  });
  if (editorResult.failed && editorResult.exitCode === undefined) {
    return getMessageFromError(editorResult);
  }
  return null;
}

async function runEditor({
  editCommand,
  editorPaneId,
}: {
  editCommand: string;
  editorPaneId: string | null;
}) {
  if (editorPaneId !== null) {
    const paneFailure = await openEditorInPane(editorPaneId, editCommand);
    if (paneFailure === null) return null;

    actions.terminal.clearEditorPaneId();
    print.warning(
      "The editor pane is gone, so the editor will cover the screen",
    );
  }

  return await runEditorFullScreen(editCommand);
}

export async function spawnAndReadEditorContent(opts?: {
  includeClipboardSuffix?: boolean;
  typedChar?: string;
}) {
  cancelDing();

  const includeClipboardSuffix = opts?.includeClipboardSuffix ?? false;
  const typedChar = opts?.typedChar ?? "";

  const initialContent = await getEditorInitialContent({
    includeClipboardSuffix,
    typedChar,
  });

  const tempFile = getState().terminal.tempFilePaths.editor;

  const editCommand = getEditCommand(tempFile);

  const writeResult = await tryCatchAsync(
    fsDeps.writeFile(tempFile, initialContent),
  );
  if (!writeResult.ok) {
    print.error(
      `Failed to write to temp file. Error: ${getMessageFromError(writeResult.error)}`,
    );
    return null;
  }

  const statBefore = await tryCatchAsync(fsDeps.stat(tempFile));

  const editorFailure = await runEditor({
    editCommand,
    editorPaneId: getState().terminal.editorPaneId,
  });
  if (editorFailure !== null) {
    print.error(`Error while spawning the editor: ${editorFailure}`);
    await tryCatchAsync(fsDeps.unlink(tempFile));
    return null;
  }

  const statAfter = await tryCatchAsync(fsDeps.stat(tempFile));

  const readResult = await tryCatchAsync(fsDeps.readFile(tempFile, "utf8"));
  if (!readResult.ok) {
    print.error("Failed to read from temp file");
    await tryCatchAsync(fsDeps.unlink(tempFile));
    return null;
  }
  await tryCatchAsync(fsDeps.unlink(tempFile));

  if (
    statBefore.ok &&
    statAfter.ok &&
    statBefore.value.mtimeMs === statAfter.value.mtimeMs
  ) {
    return null;
  }

  const trimmedBefore = initialContent.trim();
  const trimmedAfter = readResult.value.trim();

  if (trimmedAfter === "") {
    if (trimmedBefore !== "") {
      actions.terminal.setEditorInputValue(null);
    }
    return null;
  }

  actions.terminal.setEditorInputValue(readResult.value);
  return normalizeNewline(readResult.value);
}

export async function pageEditStr({ isTyped = false }: SpacingOpts = {}) {
  const { editorInputValue } = getState().terminal;
  if (editorInputValue === null) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("Editor is empty"),
    );
    return;
  }

  const initialContentStr = `# [lasso] Editor content ${formatTokenCountAside(editorInputValue)}

${editorInputValue}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

async function pageForInvalidCommand(rawInput: string) {
  const initialContentStr = `# Invalid command: \`${rawInput}\`

## Available commands

${getAvailableCommandsStr({ includeTokenCount: true })}

## Available skills

${getAvailableSkills()
  .map(
    (skill) =>
      `- ${skill.name} ${formatTokenRangeAside(skill.description, skill.content)}`,
  )
  .join("\n")}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageCommands() {
  const initialContentStr = `# [lasso] Available commands:

${getAvailableCommandsStr({ includeTokenCount: true })}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageSkills({ isTyped = false }: SpacingOpts = {}) {
  if (getState().content.skills.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No available skills"),
    );
    return;
  }

  const initialContentStr = `# [lasso] Available skills:

${getAvailableSkills()
  .map(
    (
      skill,
    ) => `- **${skill.name}** ${formatTokenRangeAside(skill.description, skill.content)}: ${skill.description}
  ${skill.dir}`,
  )
  .join("\n")}`;

  await openWithPager({
    contentType: "markdown",
    initialContentStr,
    anchor: "start",
  });
}

export async function pageContext({ isTyped = false }: SpacingOpts = {}) {
  if (getState().content.contextEntries.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No available context files"),
    );
    return;
  }

  const contextFiles = getState().content.contextEntries.map(
    (context) =>
      `- ${context.filePath} ${formatTokenCountAside(context.content)}`,
  );

  const contextSkillFiles = getState()
    .content.skills.filter((skill) =>
      skill.name.startsWith(contextFileSkillNamePrefix),
    )
    .map(
      (skill) =>
        `- ${join(skill.dir, "AGENTS.md")} ${formatTokenRangeAside(skill.description, skill.content)}`,
    );

  const formatted = contextFiles.concat(contextSkillFiles).join("\n");

  const initialContentStr = `# [lasso] Available context files:

${formatted}`;
  await openWithPager({
    contentType: "markdown",
    initialContentStr,
    anchor: "start",
  });
}

export function fork(args: string) {
  const parts = splitArgs(args);

  if (args === "" || parts.length !== 1) {
    print.error("Usage: /fork [session id or index]");
    return false;
  }
  const sessionIdOrIdx = parts[0];
  assertAtBuildtime(sessionIdOrIdx !== undefined);

  const savedSessions = getState().session.savedSessions;
  for (let idx = 0; idx < savedSessions.length; idx++) {
    const savedSession = savedSessions[idx];
    assertAtBuildtime(savedSession !== undefined);
    const { sessionId } = savedSession;

    if (sessionId !== sessionIdOrIdx && String(idx) !== sessionIdOrIdx) {
      continue;
    }
    const leftSessionId = getState().session.sessionId;
    const success = forkSession(sessionId);
    if (success) {
      print.doing("Forked session: ", { appendNewline: false });
      print.infoSubtle(
        `${getState().session.sessionId}, left ${leftSessionId}`,
      );
      return true;
    }
    return false;
  }

  errorWithSpacing(() => {
    print.error(
      `No conversation found with session id or index: ${sessionIdOrIdx}`,
    );
  });
  return false;
}

export function printSessionId() {
  const { sessionId, forkedFromSessionId } = getState().session;
  print.infoSubtle(
    forkedFromSessionId === null
      ? sessionId
      : `${sessionId} (forked from ${forkedFromSessionId})`,
  );
}

export function printKeymaps() {
  successWithSpacing(() => {
    print.info("Keymaps:");
    for (const [command, keymap] of Object.entries(getState().config.keymaps)) {
      print.plain(`- ${command}: ${stringify(keymap, { space: 0 })}`);
    }
  });
}

export function printUsage() {
  const { model } = getState().config;
  const pricing = getState().config.pricingPerModel[model];
  const tokenUsageForSession = sumUsageTokens(
    getState().usage.modelUsageForSession[model] ?? [],
  );
  const { spendTracking } = getState().config;

  const usedInSession = (() => {
    const tokensInSession = `${(tokenUsageForSession.inputTokens + tokenUsageForSession.outputTokens).toLocaleString()} tokens`;
    if (pricing === undefined) {
      return tokensInSession;
    }
    const dollarsInSession = `$${getPrettyMoney(getUsageMoneyForModel(tokenUsageForSession, pricing))}`;
    return `${tokensInSession}, ${dollarsInSession}`;
  })();

  successWithSpacing(() => {
    print.info("Usage:");
    print.plain(`- Session: ${usedInSession}`);

    if (!isSpendTrackingDisabled()) {
      assertAtBuildtime(spendTracking !== undefined);
      assertAtBuildtime(pricing !== undefined);
      const costForSpendWindow = getSpendWindowCost(pricing);
      const limitClause =
        spendTracking.dollarLimit === undefined
          ? ""
          : ` of $${getPrettyMoney(spendTracking.dollarLimit)} limit`;

      print.plain(
        `- ${spendTracking.window} window: $${getPrettyMoney(costForSpendWindow)}${limitClause}`,
      );
    }
  });
}

export function printTokens() {
  const tokensByArea = getTokensByArea();
  const total =
    tokensByArea.messages +
    tokensByArea.context +
    tokensByArea.tools +
    tokensByArea.basePrompt +
    tokensByArea.skills;

  const prettyContextWindowUsageRaw = getPrettyContextWindowUsage();
  const contextWindowUsage = ` (${prettyContextWindowUsageRaw})`;

  successWithSpacing(() => {
    print.info(`Token count: ${total.toLocaleString()}${contextWindowUsage}`);
    print.plain(getPrettyTokensByArea());
    printNewline();
  });
}

export function newCommand() {
  startNewSession();
  print.doing("Started a new session: ", { appendNewline: false });
  print.infoSubtle(getState().session.sessionId);
  // the next api call only reports its token usage after it completes, so seeding with the
  // request input approximation keeps the context window percent from displaying 0% in the meantime
  actions.usage.setRequestInputTokens(getApproxRequestInputTokens());
  actions.usage.setRequestInputTokensCharLength(getRequestInputCharLength());
  actions.usage.setModelUsageForSession({});
}

export async function pageHistory({ isTyped = false }: SpacingOpts = {}) {
  const { transcript } = getState().conversation;

  if (transcript.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No chat history"),
    );
    return;
  }

  const formattedTranscript = transcript
    .map(
      ({ message, role, timestamp }) => `${getPrettyDate(timestamp)}  *${role}*
${normalizeNewline(message, { count: 0 })}`,
    )
    .join("\n\n");

  const initialContentStr = `# [lasso] Chat history

${formattedTranscript}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "end",
  });
}

export async function pageMail({ isTyped = false }: SpacingOpts = {}) {
  const { sessionId } = getState().session;
  const entries = readSessionMail(sessionId);

  if (entries === null) return;

  if (entries.length === 0) {
    streamingSupportedWithSpacing(isTyped, () => print.warning("No mail"));
    return;
  }

  const formattedMail = entries
    .map((entry) => {
      const body = normalizeNewline(entry.body, { count: 0 });

      const deliveredSuffix = entry.delivered ? "" : " · _not yet delivered_";

      if (entry.direction === "sent") {
        if (
          entry.recipients.length === 1 &&
          entry.recipients[0] === sessionId
        ) {
          return `**${getUnicodeChar("→")} background process** · _${getPrettyDate(entry.createdAt)}_${deliveredSuffix}\n${body}`;
        }
        return `**${getUnicodeChar("→")} sent to ${entry.recipients.join(", ")}** · _${getPrettyDate(entry.createdAt)}_\n${body}`;
      }

      return `**${getUnicodeChar("←")} received from ${entry.senderSessionId}** · _${getPrettyDate(entry.createdAt)}_${deliveredSuffix}\n${body}`;
    })
    .join("\n\n");

  await openWithPager({
    initialContentStr: `# [lasso] Mail\n\n${formattedMail}`,
    contentType: "markdown",
    anchor: "end",
  });
}

export async function pageLastResponse({ isTyped = false }: SpacingOpts = {}) {
  const { messages } = getState().conversation;
  const lastMessage = messages.findLast(
    (message) => message.role === "assistant",
  );

  if (lastMessage == undefined) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No llm messages"),
    );
    return;
  }

  const contentStr = getStrFromAssistantContent(
    lastMessage.content as AssistantContent,
  );
  if (contentStr.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No llm messages"),
    );
    return;
  }

  const initialContentStr = `# [lasso] Last response ${formatTokenCountAside(contentStr)}

${contentStr}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageLastMessage({ isTyped = false }: SpacingOpts = {}) {
  const { transcript } = getState().conversation;
  const lastMessage = transcript.findLast((entry) => entry.role === "user");

  if (lastMessage == undefined) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No user message"),
    );
    return;
  }

  const contentStr = lastMessage.message;

  if (contentStr.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No user message"),
    );
    return;
  }

  const initialContentStr = `# [lasso] Last message ${formatTokenCountAside(contentStr)}

${contentStr}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageSummaries({ isTyped = false }: SpacingOpts = {}) {
  if (getState().conversation.summaries.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No conversation summaries"),
    );
    return;
  }

  const summariesStr = getState()
    .conversation.summaries.map(
      (summary, idx) =>
        `## Summary ${String(idx + 1)} (${summary.tokens.toLocaleString()} tokens, compacted at ${getPrettyDate(summary.compactedAt)})

${summary.compacted}`,
    )
    .join("\n\n");

  const initialContentStr = `# [lasso] Conversation summaries

${summariesStr}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "end",
  });
}

export async function pageLastDiff({ isTyped = false }: SpacingOpts = {}) {
  const { toolEditDiffs } = getState().conversation;

  if (toolEditDiffs.length === 0) {
    streamingSupportedWithSpacing(isTyped, () =>
      print.warning("No diffs from the last turn"),
    );
    return;
  }
  const initialContentStr = toolEditDiffs
    .map(
      ({ diffStdout, fileName }) => `${wrapInFence(fileName)}
${diffStdout}`,
    )
    .join("\n\n");

  await openWithPager({
    initialContentStr,
    contentType: "diff",
    anchor: "start",
  });
}

export async function pageTools() {
  function formatTool([name, tool]: [name: string, tool: Tool]) {
    const description =
      typeof tool.description === "string"
        ? tool.description
        : "[no description available]";

    return `- **${name}** ${formatTokenCountAside(stringify(tool, { space: 0 }))}: ${description}`;
  }

  const formattedHarnessTools = Object.entries(harnessTools).map((entry) =>
    formatTool(entry),
  );

  const formattedMCPTools = Object.values(getState().mcp.toolSets).flatMap(
    (mcpToolSet) =>
      Object.entries(mcpToolSet).map((toolEntry) => formatTool(toolEntry)),
  );

  const initialContentStr = `# [lasso] Available tools:

${formattedHarnessTools.concat(formattedMCPTools).join("\n")}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

export function steerCommand({ isTyped = false }: SpacingOpts = {}) {
  if (isTyped) {
    errorWithSpacing(() => {
      print.warning(
        "/steer can only be triggered via a keymap during an ongoing agent turn",
      );
    });
    return;
  }

  if (getState().abortControllers.apiStream === null) {
    streamingSupportedWithSpacing(isTyped, () => {
      print.warning(
        "/steer can only be triggered during an ongoing agent turn",
      );
    });
    return;
  }

  if (getState().terminal.editorInputValue === null) {
    print.warning("The editor is empty, unable to steer");
    return;
  }

  cancelApiStreamForSteering();
}

export function warnOnMissingTranscribeConfig() {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);

  const {
    transcriptionModel,
    transcriptionSdkProvider,
    transcriptionApiKeyEnv,
  } = getState().config;
  const transcriptionApiKey = processDeps.env.get(transcriptionApiKeyEnv);

  const warningMessages: string[] = [];

  if (transcriptionApiKey === undefined) {
    warningMessages.push(
      `Set the \`${transcriptionApiKeyEnv}\` environment variable, e.g. \`export ${transcriptionApiKeyEnv}=...\``,
    );
  }

  if (transcriptionSdkProvider === undefined) {
    warningMessages.push(
      "Set `transcriptionSdkProvider` in your config file (`openai` or `google`)",
    );
  }

  if (transcriptionModel === undefined) {
    warningMessages.push("Set `transcriptionModel` in your config file");
  }

  if (warningMessages.length > 0) {
    const formattedMessages = warningMessages
      .map((message) => `- ${message}`)
      .join("\n");

    const warning = `Warning! You're missing required configuration options for /record.
${formattedMessages}`;

    print.warning(warning, { whileBuffering: true });
    return true;
  }
  return false;
}

export function recordInput(tempFile: string) {
  const abortController = getState().abortControllers.recordProcess;
  assertAtBuildtime(abortController !== null);

  const subprocess = execaDeps.execa(
    "sox",
    [
      "-d", // use the default audio input device as the input
      "-t",
      "wav", // output file type: raw audio with no header, just samples
      "-r",
      "16000", // output sample rate: 16000 samples per second
      "-c",
      "1", // output channels: mono
      "-b",
      "16", // output bit depth: 16 bits per sample
      tempFile,
    ],
    { stdio: ["ignore", "pipe", "ignore"], reject: false },
  );

  abortController.signal.addEventListener("abort", () => {
    subprocess.kill("SIGINT");
  });

  return {
    stop: () => subprocess.kill("SIGINT"),
    recordingFinished: subprocess,
    recordingReady: once(subprocess.nodeChildProcess, "spawn"),
  };
}

export async function transcribeInput(buffer: Buffer): Promise<Option<string>> {
  const transcriptionAbortController =
    getState().abortControllers.transcription;
  assertAtBuildtime(transcriptionAbortController !== null);

  const { transcriptionModel } = getState().config;
  assertAtBuildtime(transcriptionModel !== undefined);

  const transcribeResult = await tryCatchAsync(
    aiDeps.transcribe({
      model: getTranscriptionProvider().transcription(transcriptionModel),
      audio: buffer,
      abortSignal: transcriptionAbortController.signal,
    }),
  );
  if (!transcribeResult.ok) return transcribeResult;
  return { ok: true, value: transcribeResult.value.text };
}

export async function recordAndTranscribeInput({
  isTyped = false,
}: SpacingOpts = {}) {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);

  const missingConfig = warnOnMissingTranscribeConfig();
  if (missingConfig) return null;

  const abortController = new AbortController();
  actions.abortControllers.setRecordProcess(abortController);

  const tempFile = getState().terminal.tempFilePaths.recorder;

  async function cleanup() {
    await tryCatchAsync(fsDeps.unlink(tempFile));
  }

  const { stop, recordingFinished, recordingReady } = recordInput(tempFile);

  const readyResult = await tryCatchAsync(recordingReady);
  if (!readyResult.ok) {
    actions.abortControllers.setRecordProcess(null);
    print.error(`Recording failed: ${getMessageFromError(readyResult.error)}`, {
      whileBuffering: !isTyped,
    });
    await cleanup();
    return null;
  }

  const query = `${wrapInColor("⏺", "red")} Press enter to stop recording `;
  let questionPromise: Promise<string>;

  if (isTyped) {
    questionPromise = rl.question(query, { signal: abortController.signal });
  } else {
    print.plain(query.concat("\n"), {
      appendNewline: false,
      whileBuffering: true,
    });
    // rl.question writes its prompt through mutedStdout which drops output
    // during the recording, so the banner is printed directly instead
    questionPromise = rl.question("", { signal: abortController.signal });
  }
  const finishRecordingResult = await tryCatchAsync(questionPromise);
  stop();

  await recordingFinished;
  actions.abortControllers.setRecordProcess(null);
  if (!finishRecordingResult.ok) {
    if (isAbortError(finishRecordingResult.error)) {
      print.warning("Cancelled");
      await cleanup();
      return null;
    }

    print.error(
      `Error while prompting the user to stop recording: ${getMessageFromError(finishRecordingResult.error)}`,
      { whileBuffering: !isTyped },
    );
    await cleanup();
    return null;
  }

  const readResult = await tryCatchAsync(fsDeps.readFile(tempFile));
  await cleanup();
  if (!readResult.ok) {
    print.error(
      `Error while reading the temp file that was recorded to: ${getMessageFromError(readResult.error)}`,
      { whileBuffering: !isTyped },
    );
    return null;
  }

  const transcriptionAbortController = new AbortController();
  actions.abortControllers.setTranscription(transcriptionAbortController);
  print.doing("Transcribing" + getUnicodeChar("…"), {
    whileBuffering: !isTyped,
  });
  const transcribeResult = await transcribeInput(readResult.value);
  actions.abortControllers.setTranscription(null);

  if (!transcribeResult.ok) {
    if (isAbortError(transcribeResult.error)) {
      await cleanup();
      return null;
    }

    print.error(
      `Error while transcribing: ${getMessageFromError(transcribeResult.error)}`,
      { whileBuffering: !isTyped },
    );
    return null;
  }

  if (transcribeResult.value === "") {
    print.error("Empty transcription result");
    return null;
  }

  print.info("Transcribed: ", { appendNewline: false, whileBuffering: true });
  print.plain(transcribeResult.value, { whileBuffering: true });
  return "[Message transcribed; may contain errors] ".concat(
    transcribeResult.value,
  );
}

export function getStrFromAssistantContent(content: AssistantContent) {
  if (typeof content === "string") return content;
  return content
    .map((c) => {
      const { type: ctype } = c;
      switch (ctype) {
        case "text": {
          return c.text;
        }
        case "file":
        case "custom":
        case "reasoning":
        case "reasoning-file":
        case "tool-call":
        case "tool-result":
        case "tool-approval-request": {
          return "";
        }
        default: {
          ctype satisfies never;
          return "";
        }
      }
    })
    .join("\n");
}

const reloadTempFilePrefixes = [
  "global",
  "local",
  "applied",
  "mcp",
  "context",
  "skills",
  "commands",
] as const;

type ReloadTempFilePrefixes = (typeof reloadTempFilePrefixes)[number];
const getReloadTempFileDiffTitle = (): Record<
  ReloadTempFilePrefixes,
  string
> => ({
  global: `Global config from path: ${getGlobalConfigPath()}`,
  local: `Local config from path: ${getLocalConfigPath()}`,
  applied: "Applied config:",
  mcp: "MCP servers and tools:",
  commands: "Custom slash commands:",
  context: "Agent context:",
  skills: "Agent skills:",
});

const getReloadTempFileStr = (): Record<ReloadTempFilePrefixes, string> => ({
  global: markdownFence("yaml", getState().content.globalConfigStr),
  local: markdownFence("yaml", getState().content.localConfigStr),
  applied: markdownFence("json", stringify(getState().config, { space: 2 })),
  mcp: getMcpStr(),
  context: getState().content.contextStr,
  commands: getCustomSlashCommandsStr(),
  skills: getState().content.skillsStr,
});

export async function pageSavedSessions() {
  const savedSessions = getState().session.savedSessions;
  if (savedSessions.length === 0) {
    print.warning("No sessions");
    return;
  }

  const previewsBySessionId = new Map(
    (listSessionHistoriesWithPreviews() ?? []).map(
      ({ sessionId, previews }) => [sessionId, previews],
    ),
  );

  const contentStr = savedSessions
    .map(({ sessionId }, idx) => {
      const previews = previewsBySessionId.get(sessionId) ?? [];
      const bullets = previews
        .map(({ role, message }) => {
          const prefix = `  - _${role}_: `;
          return `${prefix}${truncateExactLine(message, prefix.length)}`;
        })
        .join("\n");

      return `- **${String(idx)}**: ${sessionId}\n${bullets}`;
    })
    .join("\n\n");

  const initialContentStr = `# [lasso] Saved sessions

${contentStr}`;

  await openWithPager({
    initialContentStr,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageProcesses() {
  const processes = listProcesses();
  if (processes.length === 0) {
    print.warning("No background processes");
    return;
  }

  const contentStr = processes
    .map(({ pid, command, kind, isRunning, exitCode }, idx) => {
      const state = isRunning
        ? "running"
        : `exit code ${exitCode === null ? "unknown" : String(exitCode)}`;

      return [
        `${String(idx + 1)}. \`${command}\``,
        `    - _pid_: ${String(pid)}`,
        `    - _kind_: ${kind}`,
        `    - _state_: ${state}`,
      ].join("\n");
    })
    .join("\n\n");

  await openWithPager({
    initialContentStr: `# [lasso] Processes

${contentStr}`,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageLiveSessions() {
  const sessions = listSessions();
  if (sessions === null) return;

  if (sessions.length === 0) {
    print.warning("No live sessions");
    return;
  }

  const liveSessions = sessions.filter(({ isAlive }) => isAlive);
  const unaliveSessions = sessions.filter(({ isAlive }) => !isAlive);
  const contentStr = [...liveSessions, ...unaliveSessions]
    .map(
      ({
        sessionId,
        cwd,
        parentSessionId,
        lastAliveAt,
        isAlive,
        isSelf,
        prompt,
        isReadOnly,
        unreadMailCount,
      }) => {
        const marker = isSelf ? " (this session)" : "";
        return [
          `- **${sessionId}**${marker}`,
          `  - _task_: ${prompt ?? "none"}`,
          `  - _read-only_: ${isReadOnly ? "yes" : "no"}`,
          `  - _cwd_: ${cwd}`,
          `  - _last heartbeat_: ${getPrettyDate(lastAliveAt)}`,
          `  - _alive_: ${isAlive ? "yes" : "no"}`,
          `  - _parent_: ${parentSessionId ?? "none"}`,
          `  - _undelivered mail_: ${String(unreadMailCount)}`,
        ].join("\n");
      },
    )
    .join("\n\n");

  await openWithPager({
    initialContentStr: `# [lasso] Sessions\n\n${contentStr}`,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function pageSubagents() {
  const subagents = listSubagents();
  if (subagents === null) return;

  if (subagents.length === 0) {
    print.warning("No subagents");
    return;
  }

  const now = Date.now();
  const contentStr = subagents
    .map(
      ({
        sessionId,
        prompt,
        isReadOnly,
        cwd,
        lastAliveAt,
        isAlive,
        unreadMailCount,
        process,
      }) => {
        const sessionLines = [
          `## ${sessionId}`,
          "",
          "### Session:",
          "",
          `- _task_: ${prompt ?? "none"}`,
          `- _read-only_: ${isReadOnly ? "yes" : "no"}`,
          `- _cwd_: ${cwd}`,
          `- _last heartbeat_: ${getTimeAgo(lastAliveAt, now)}`,
          `- _alive_: ${isAlive ? "yes" : "no"}`,
          `- _undelivered mail_: ${String(unreadMailCount)}`,
          "",
          "### Process:",
          "",
        ];
        const processLines =
          process === null
            ? ["- _process_: none"]
            : [
                `- _pid_: ${String(process.pid)}`,
                `- _started_: ${getTimeAgo(process.startedAt, now)}`,
                `- _running_: ${process.isRunning ? "yes" : "no"}`,
                ...(process.isRunning
                  ? []
                  : [
                      `- _exit code_: ${process.exitCode === null ? "unknown" : String(process.exitCode)}`,
                    ]),
              ];

        return [...sessionLines, ...processLines].join("\n");
      },
    )
    .join("\n\n");

  await openWithPager({
    initialContentStr: `# [lasso] Subagents\n\n${contentStr}`,
    contentType: "markdown",
    anchor: "start",
  });
}

export async function getAvailableSlashCommands() {
  const seenSlashCommands = new Set<string>();
  const { include, exclude } = getState().config.slashCommandGlobs;
  const excludePatterns = exclude.map(expandGlobPattern);
  const isExcluded = (filePath: string) =>
    excludePatterns.some((pattern) => matchesGlob(filePath, pattern));

  const entries: SlashCommand[] = [];
  const slashCommandFilePaths: string[] = [];

  for (const includePattern of include) {
    const globResult = await tryCatchAsync(
      fsDeps.glob(expandGlobPattern(includePattern)),
    );
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the slash command files for the glob \`${includePattern}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    if (globResult.value.length === 0) {
      actions.content.appendConfigWarningMessage(
        `The slash command glob \`${includePattern}\` matched no files`,
      );
      continue;
    }
    slashCommandFilePaths.push(...globResult.value);
  }

  const slashCommandDirs = [
    getLocalSlashCommandDir(),
    getLocalAgentSlashCommandDir(),
    getGlobalSlashCommandDir(),
    getGlobalAgentSlashCommandDir(),
  ];

  for (const dir of slashCommandDirs) {
    const glob = resolve(processDeps.cwd(), dir, "**/*.md");
    const globResult = await tryCatchAsync(fsDeps.glob(glob));
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the slash command files in \`${dir}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    slashCommandFilePaths.push(...globResult.value);
  }

  for (const filePath of slashCommandFilePaths) {
    if (isExcluded(filePath)) continue;
    const readResult = await tryCatchAsync(fsDeps.readFile(filePath, "utf8"));
    if (!readResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to read the slash command file at \`${filePath}\`, ignoring. Error: ${getMessageFromError(readResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    const name = basename(filePath, extname(filePath));
    if (seenSlashCommands.has(name)) continue;
    seenSlashCommands.add(name);

    entries.push({ filePath, name, content: readResult.value });
  }

  return entries;
}

export function shouldResolveSlashCommand(
  rawInput: string | null,
  { forceKnownCommand }: { forceKnownCommand: boolean },
): boolean {
  if (rawInput === null) return false;

  const trimmed = rawInput.trim();
  if (trimmed.includes("\n")) return false;
  if (trimmed.at(0) !== "/") return false;

  const spaceIdx = trimmed.search(/\s+/);
  if (forceKnownCommand) {
    const command = (() => {
      if (spaceIdx === -1) return trimmed.slice(1);
      return trimmed.slice(1, spaceIdx);
    })();

    const customSlashCommands = getState().content.slashCommands.map(
      ({ name }) => name,
    );

    const skillNames = getAvailableSkills().map(({ name }) => name);

    return [
      ...builtinSlashCommands,
      ...customSlashCommands,
      ...skillNames,
    ].includes(command);
  }

  return true;
}

interface SlashCommandOutcome {
  handled: boolean;
  inputFromCommand: string | null;
}

function isBuiltinSlashCommand(
  command: string,
): command is BuiltinSlashCommand {
  return Object.hasOwn(slashCommandDescriptors, command);
}

function getSlashCommandDescriptor(
  command: BuiltinSlashCommand,
): SlashCommandDescriptor {
  return slashCommandDescriptors[command];
}

function getCommandArgs(commandWithArgs: string) {
  return splitArgs(commandWithArgs).slice(1).join(" ");
}

function resolveCustomSlashCommand(commandStr: string): SlashCommandOutcome {
  if (commandStr === "") {
    return { handled: false, inputFromCommand: null };
  }

  const spaceIdx = commandStr.search(/\s+/);

  const command = (() => {
    if (spaceIdx === -1) {
      return commandStr;
    }
    return commandStr.slice(0, spaceIdx);
  })();

  const commandContext = (() => {
    if (spaceIdx === -1) return null;
    return commandStr.slice(spaceIdx).trimStart();
  })();

  const matchedCommand = getState().content.slashCommands.find(
    ({ name }) => name === command,
  );
  if (matchedCommand !== undefined) {
    print.doing(`${bold("Executing command")}:`, { appendNewline: false });
    print.infoSubtle(" /".concat(command));
    return {
      handled: true,
      inputFromCommand: getCustomSlashCommandInput({
        matchedCommand,
        commandContext,
      }),
    };
  }

  const matchedSkill = getAvailableSkills().find(
    ({ name }) => name === command,
  );
  if (matchedSkill !== undefined) {
    print.doing(`${bold("Executing skill")}:`, { appendNewline: false });
    print.infoSubtle(" /".concat(command));
    return {
      handled: true,
      inputFromCommand: getSkillInput({
        matchedSkill,
        commandContext,
      }),
    };
  }

  return { handled: false, inputFromCommand: null };
}

export function getCustomSlashCommandInput({
  matchedCommand,
  commandContext,
}: {
  matchedCommand: SlashCommand;
  commandContext: string | null;
}) {
  if (commandContext === null || commandContext === "") {
    return normalizeNewline(matchedCommand.content, { count: 0 });
  }

  return `# [lasso] Follow the instructions below along with the provided context:

## [lasso] Context
${normalizeNewline(commandContext, { count: 0 })}

## [lasso] Instructions
${normalizeNewline(matchedCommand.content, { count: 0 })}`;
}

export function getSkillInput({
  matchedSkill,
  commandContext,
}: {
  matchedSkill: Skill;
  commandContext: string | null;
}) {
  if (commandContext === null || commandContext === "") {
    return normalizeNewline(matchedSkill.content, { count: 0 });
  }

  return `# [lasso] Follow the skill below along with the provided context:

## [lasso] Skill metadata
- name: ${matchedSkill.name}
- dir: ${matchedSkill.dir}
- description: ${matchedSkill.description}

## [lasso] Context
${normalizeNewline(commandContext, { count: 0 })}

## [lasso] Skill
${normalizeNewline(matchedSkill.content, { count: 0 })}`;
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
  const { loadingStateTimeout, isNonBlockingProcessOngoing } =
    getState().terminal;
  return loadingStateTimeout !== null || isNonBlockingProcessOngoing;
}

let isSuspendPending = false;

function suspendProcess() {
  if (isSuspendPending) return;

  // one ctrl z reaches both this listener and readline's, and a second
  // SIGTSTP stops the process again as soon as SIGCONT arrives
  isSuspendPending = true;
  processDeps.nextTick(() => {
    isSuspendPending = false;
  });

  processDeps.stdin.setRawMode(false);
  processDeps.once("SIGCONT", resumeProcess);
  processDeps.kill(0, "SIGTSTP");
}

function resumeProcess() {
  processDeps.stdin.setRawMode(true);

  const rl = getState().terminal.rl;
  if (rl !== null) redrawPendingQuestion(rl);
}

export function initSigTstp(rl: readline.Interface) {
  rl.on("SIGTSTP", suspendProcess);
}

export function initStdin() {
  if (stdin.isTTY) {
    // switch the terminal out of cooked mode:
    // - deliver each keystroke to the process as it is typed instead of after enter
    // - stop the kernel from echoing input
    // - stop ctrl+c from generating SIGINT so it arrives as a regular keypress
    // after readline is initialized:
    // - rl echos input, which is selectively muted via mutedStdout
    // - rl has its own SIGINT handler
    stdin.setRawMode(true);
  }

  // decode raw stdin bytes into "keypress" events so the listener below receives structured keys
  emitKeypressEvents(stdin);

  stdin.on("keypress", (_char: string, key: Key) => {
    if (key.ctrl === true && key.name === "z") {
      suspendProcess();
      return;
    }

    if (getState().terminal.isInitializing) {
      if (key.ctrl === true && key.name === "c") {
        void exit({ code: 130, isTyped: false });
      }
    }
  });
}

export function padScreenToBottom() {
  if (!processDeps.stdout.isTTY()) return;
  const rows = processDeps.stdout.getRows();
  if (rows === undefined) return;
  processDeps.stdout.write("\n".repeat(rows));
}

export function initStdout() {
  if (stdout.isTTY) {
    stdout.on("resize", () => {
      mutedStdout.emit("resize");
    });
  }
}

function abortRlQuestionForEditorIfActive(editorContent: string) {
  if (!isQuestionPending()) return;

  const rl = clearRlLine();
  assertAtBuildtime(rl !== null);

  const truncatedFirstLine = truncateExactLine(
    editorContent,
    getState().config.promptPrefix.length,
  );
  rl.write(truncatedFirstLine);
  actions.terminal.appendStdoutTail(truncatedFirstLine);

  cancelPendingQuestionForEditor();
}

export function isTypeableKey(key: Key) {
  const isNotTypeable = key.ctrl === true || key.meta === true;
  return !isNotTypeable;
}

export function initSigInt(rl: readline.Interface) {
  rl.on("SIGINT", () => {
    const apiStream = getState().abortControllers.apiStream;
    const interruptWithEditorContent =
      getState().abortControllers.interruptWithEditorContent;
    const question = getState().abortControllers.question;
    const recordProcess = getState().abortControllers.recordProcess;
    const transcription = getState().abortControllers.transcription;
    const executeUserInput = getState().abortControllers.executeUserInput;

    const controllers = [
      apiStream,
      interruptWithEditorContent,
      question,
      transcription,
      executeUserInput,
    ];
    assertAtBuildtime(controllers.filter((c) => c !== null).length <= 1);

    if (executeUserInput !== null) {
      executeUserInput.abort();
      return;
    }

    if (recordProcess !== null) {
      recordProcess.abort();
      return;
    }

    if (apiStream !== null) {
      apiStream.abort();
      return;
    }

    if (transcription !== null) {
      transcription.abort();
      return;
    }

    if (question !== null) {
      if (rl.line.length > 0) {
        clearRlLine();
        return;
      }
      cancelPendingQuestionForSigInt();
    }

    if (interruptWithEditorContent !== null) {
      interruptWithEditorContent.abort();
    }
  });
}

export function clearRlLine(): readline.Interface | null {
  const rl = getState().terminal.rl;
  assertAtBuildtime(rl !== null);
  rl.write(null, { ctrl: true, name: "e" });
  rl.write(null, { ctrl: true, name: "u" });
  return rl;
}

const mailCancelReason = Symbol("mailCancelReason");
const editorCancelReason = Symbol("editorCancelReason");
const sigIntCancelReason = Symbol("sigIntCancelReason");
const steeringCancelReason = Symbol("steeringCancelReason");

function abortPendingQuestion(reason: symbol) {
  const abortController = getState().abortControllers.question;
  if (abortController === null) return;
  abortController.abort(reason);
}

export function cancelPendingQuestionForMail() {
  abortPendingQuestion(mailCancelReason);
}

export function cancelPendingQuestionForEditor() {
  abortPendingQuestion(editorCancelReason);
}

export function cancelPendingQuestionForSigInt() {
  abortPendingQuestion(sigIntCancelReason);
}

export function isQuestionCancelledForMail(abortController: AbortController) {
  return abortController.signal.reason === mailCancelReason;
}

export function isQuestionCancelledForEditor(abortController: AbortController) {
  return abortController.signal.reason === editorCancelReason;
}

export function isQuestionCancelledForSigInt(abortController: AbortController) {
  return abortController.signal.reason === sigIntCancelReason;
}

export function cancelApiStreamForSteering() {
  const abortController = getState().abortControllers.apiStream;
  if (abortController === null) return;
  abortController.abort(steeringCancelReason);
}

export function isApiStreamCancelledForSteering(
  abortController: AbortController,
) {
  return abortController.signal.reason === steeringCancelReason;
}

async function reload(reloadState: () => Promise<void>) {
  resetConfigMessages();

  const beforeFiles = await Promise.all(
    reloadTempFilePrefixes.map((prefix) =>
      createTempFile({
        pathPrefix: `lasso-${prefix}-before`,
        initialContentStr: getReloadTempFileStr()[prefix],
      }),
    ),
  );

  await reloadState();

  const afterFiles = await Promise.all(
    reloadTempFilePrefixes.map((prefix) =>
      createTempFile({
        pathPrefix: `lasso-${prefix}-after`,
        initialContentStr: getReloadTempFileStr()[prefix],
      }),
    ),
  );
  const diffResults = [];
  for (let i = 0; i < reloadTempFilePrefixes.length; i++) {
    const prefix = reloadTempFilePrefixes[i];
    assertAtBuildtime(prefix !== undefined);

    const beforeFile = beforeFiles[i];
    if (beforeFile === null || beforeFile === undefined) {
      continue;
    }

    const afterFile = afterFiles[i];
    if (afterFile === null || afterFile === undefined) {
      await tryCatchAsync(fsDeps.unlink(beforeFile));
      continue;
    }

    const diffResult = await tryCatchAsync(
      execGitDiff({
        tempFileBeforePath: beforeFile,
        tempFileAfterPath: afterFile,
      }),
    );

    if (!diffResult.ok) {
      for (const path of beforeFiles
        .concat(afterFiles)
        .filter((p) => p !== null)) {
        await tryCatchAsync(fsDeps.unlink(path));
      }
      print.error(
        `An error occurred when getting the diff: ${getMessageFromError(diffResult.error)}`,
      );
      return;
    }

    if (diffResult.value.stdout.length > 0) {
      diffResults.push(
        `${getReloadTempFileDiffTitle()[prefix]}
${normalizeNewline(diffResult.value.stdout)}`,
      );
    }
  }
  for (const path of beforeFiles.concat(afterFiles).filter((p) => p !== null)) {
    await tryCatchAsync(fsDeps.unlink(path));
  }

  const diff = diffResults.join("\n");
  if (diff.length === 0) {
    print.doing("No diff from reload");
  } else {
    await openWithPager({
      initialContentStr: diff,
      contentType: "diff",
      anchor: "start",
    });
  }
  printLargeContextOverheadWarning();
  printMissingConfigWarnings();
}

async function resolveBuiltinSlashCommand(
  commandWithArgs: string,
  reloadState: () => Promise<void>,
): Promise<SlashCommandOutcome> {
  const [commandStr] = splitArgs(commandWithArgs);
  assertAtBuildtime(commandStr !== undefined);

  if (!isBuiltinSlashCommand(commandStr)) {
    return { handled: false, inputFromCommand: null };
  }

  const descriptor = getSlashCommandDescriptor(commandStr);

  if (descriptor.takesArgs !== true && hasArgs(commandWithArgs)) {
    print.error(`Usage: /${commandStr}`);
    return { handled: true, inputFromCommand: null };
  }

  const inputFromCommand = await descriptor.onTyped({
    args: getCommandArgs(commandWithArgs),
    reloadState,
  });
  return { handled: true, inputFromCommand };
}

async function resolveSlashCommand(
  reloadState: () => Promise<void>,
  rawInput: string,
) {
  const commandWithoutSlash = rawInput.trim().slice(1);
  const builtinSlashCommandOutcome = await resolveBuiltinSlashCommand(
    commandWithoutSlash,
    reloadState,
  );
  if (builtinSlashCommandOutcome.handled) {
    return builtinSlashCommandOutcome.inputFromCommand;
  }

  const customSlashCommandOutcome =
    resolveCustomSlashCommand(commandWithoutSlash);
  if (customSlashCommandOutcome.handled) {
    return customSlashCommandOutcome.inputFromCommand;
  }

  await pageForInvalidCommand(rawInput);
  return null;
}

function typeCommand(rl: readline.Interface, command: string) {
  rl.write(null, { ctrl: true, name: "u" });
  const output = `/${command}\n`;
  rl.write(output);
  actions.terminal.appendStdoutTail(output);
}

function typeCommandIfQuestionPending(
  rl: readline.Interface,
  command: BuiltinSlashCommand,
) {
  if (!isQuestionPending()) return;
  typeCommand(rl, command);
}

// Reprints the readline prompt line and any half-typed input after pager
// commands so the pending question and its input stay visible and editable
export function redrawPendingQuestion(rl: readline.Interface) {
  if (!isQuestionPending()) return;
  rl.prompt(true);
  actions.terminal.appendStdoutTail(getState().config.promptPrefix);
}

export function isPrintableCharacter(
  char: string | undefined,
  key: Key,
): char is string {
  if (typeof char !== "string" || char.length === 0) return false;
  if (!isTypeableKey(key)) return false;
  const codePoint = char.codePointAt(0);
  if (codePoint === undefined) return false;
  // 32 starts printable ASCII, 127 is DEL, and 160 is past the C1 control range.
  return codePoint >= 32 && (codePoint < 127 || codePoint >= 160);
}

async function openEditor(
  rl: readline.Interface,
  {
    clearReadlineLine,
    typedChar,
  }: { clearReadlineLine: boolean; typedChar: string },
) {
  const editorContentPromise = wrapToOpenNonBlockingProcess(
    () => spawnAndReadEditorContent({ typedChar }),
    { closeStdinGate: true },
  );
  if (clearReadlineLine) {
    rl.write(null, { ctrl: true, name: "u" });
  }
  const editorContent = await editorContentPromise;
  if (editorContent === null) {
    redrawPendingQuestion(rl);
  } else {
    abortRlQuestionForEditorIfActive(editorContent);
  }
}

function initKeypress(
  {
    reloadState,
    onExitRequested,
  }: {
    reloadState: () => Promise<void>;
    onExitRequested: () => Promise<void>;
  },
  rl: readline.Interface,
) {
  stdin.on("keypress", (char: string | undefined, key: Key) => {
    cancelDing();

    void (async () => {
      if (key.ctrl === true && key.name === "d") {
        await onExitRequested();
        return;
      }

      if (getState().terminal.isNonBlockingProcessOngoing) return;
      if (getState().terminal.isRecording) return;
      if (getState().terminal.isExecutingUserInput) return;

      const isInitializing = getState().terminal.isInitializing;
      const keymaps = getState().config.keymaps;

      for (const command of builtinSlashCommands) {
        const keymap = keymaps[command];
        if (keymap === undefined) continue;
        if (!isSameKey(key, keymap)) continue;

        const descriptor = getSlashCommandDescriptor(command);
        if (isInitializing && descriptor.opensEditor !== true) continue;

        const onKeypress = descriptor.onKeypress;
        if (onKeypress === undefined) continue;

        await onKeypress({ rl, reloadState });
        return;
      }

      for (const slashCommand of getState().content.slashCommands) {
        const keymap = keymaps[slashCommand.name];
        if (keymap === undefined) continue;
        if (!isSameKey(key, keymap)) continue;
        if (isInitializing) continue;

        if (isQuestionPending()) {
          typeCommand(rl, slashCommand.name);
        }
        return;
      }

      if (isInitializing) {
        if (isPrintableCharacter(char, key)) {
          await openEditor(rl, { clearReadlineLine: true, typedChar: char });
        }
        return;
      }

      const opensEditorOnType =
        isApiStreamOngoing() || shouldOpenEditorOnType();

      if (opensEditorOnType && isPrintableCharacter(char, key)) {
        await openEditor(rl, { clearReadlineLine: true, typedChar: char });
        return;
      }

      // mutedStdout prevents echoing, but readline's internal state still needs to be cleared
      if (getState().terminal.loadingStateTimeout !== null) {
        rl.write(null, { ctrl: true, name: "u" });
      }
    })();
  });
}

export function createCommands({
  reloadState,
  onExitRequested,
}: {
  reloadState: () => Promise<void>;
  onExitRequested: () => Promise<void>;
}) {
  return {
    resolveSlashCommand: resolveSlashCommand.bind(undefined, reloadState),
    initKeypress: initKeypress.bind(undefined, {
      reloadState,
      onExitRequested,
    }),
  };
}
