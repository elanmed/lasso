import readline from "node:readline/promises";
import { type MCPClient } from "@ai-sdk/mcp";
import {
  MISSING,
  defaultConfig,
  type DefaultedConfig,
  type Mcp,
  type ModelMessage,
  type ModelPricing,
  type ModelSummary,
  type ModelUsage,
  type Reasoning,
  type SdkProvider,
  type ToolEditDiff,
  type TranscriptEntry,
  type SpendTracking,
} from "./schemas.ts";
import { isExisty, tryCatchAsync } from "./utils.ts";
import { assertAtRuntime } from "./asserts.ts";
import { processDeps, randomDeps } from "./deps.ts";
import type { SavedSession } from "./storage.ts";

export type ContextEntrySource = "cwd" | "global" | "glob";

export interface ContextEntry {
  filePath: string;
  content: string;
  source: ContextEntrySource;
}

export type SkillSource = "local" | "global" | "glob" | "agent-context";

export interface Skill {
  name: string;
  description: string;
  dir: string;
  content: string;
  source: SkillSource;
  disableModelInvocation?: boolean;
}

export function isModelInvocableSkill(skill: Skill) {
  return skill.disableModelInvocation !== true;
}

export interface SlashCommand {
  name: string;
  filePath: string;
  content: string;
}

export type MCPToolSet = Awaited<ReturnType<MCPClient["tools"]>>;

export type MCPToolSets = Record<string, MCPToolSet>;

export type MCPClients = Record<string, MCPClient>;

export interface McpState {
  clients: MCPClients;
  toolSets: MCPToolSets;
  close: () => Promise<McpCloseError[]>;
}

export interface McpCloseError {
  clientName: string;
  error: unknown;
}

interface DebugState {
  debugLog: boolean;
  debugLogPath: string;
}

interface SessionState {
  savedSessions: SavedSession[];
  startedAt: number;
  sessionId: string;
  forkedFromSessionId: string | null;
  hasEnded: boolean;
  heartbeatTimeout: ReturnType<typeof setInterval> | null;
}

export interface RequestInputTokens {
  value: number;
  stale: boolean;
  charLength: number;
}

interface UsageState {
  requestInputTokens: RequestInputTokens;
  modelUsageForSession: Record<string, ModelUsage[]>;
  modelUsageForSpendWindow: Record<string, ModelUsage[]>;
  apiStartTime: bigint | null;
  apiEndTime: bigint | null;
}

interface ContentState {
  configErrorMessages: string[];
  configWarningMessages: string[];
  includeConfigInitMessage: boolean;
  contextEntries: ContextEntry[];
  contextStr: string;
  globalConfigStr: string;
  localConfigStr: string;
  skillsStr: string;
  skills: Skill[];
  subagentModels: string[];
  slashCommands: SlashCommand[];
  batAvailable: boolean;
}

interface TempFilePaths {
  editor: string;
  recorder: string;
  pager: string;
}

interface TerminalState {
  tempFilePaths: TempFilePaths;
  rl: readline.Interface | null;
  loadingStateTimeout: NodeJS.Timeout | null;
  loadingStateFrameIdx: number;
  isNonBlockingProcessOngoing: boolean;
  isExecutingUserInput: boolean;
  isHeadless: boolean;
  isInitializing: boolean;
  isReadOnly: boolean;
  isRecording: boolean;
  isSilent: boolean;
  isStdinGateClosed: boolean;
  isAwaitingMessage: boolean;
  canErasePromptFence: boolean;
  bufferedStdoutWhileEditorOpen: string;
  stdoutTail: string;
  editorInputValue: string | null;
  editorPaneId: string | null;
  editorPaneTick: number;
  isEditorOpen: boolean;
  tmuxWindowHeight: number | null;
}

interface ConversationState {
  messages: ModelMessage[];
  summaries: ModelSummary[];
  transcript: TranscriptEntry[];
  toolEditDiffs: ToolEditDiff[];
  lastUserMessage: string | null;
}

interface AbortControllersState {
  question: AbortController | null;
  apiStream: AbortController | null;
  executeUserInput: AbortController | null;
  interruptWithEditorContent: AbortController | null;
  recordProcess: AbortController | null;
  transcription: AbortController | null;
}

interface State {
  debug: DebugState;
  session: SessionState;
  conversation: ConversationState;
  usage: UsageState;
  content: ContentState;
  terminal: TerminalState;
  config: DefaultedConfig;
  mcp: McpState;
  abortControllers: AbortControllersState;
}

const createInitialState = (): State => ({
  debug: {
    debugLog: false,
    debugLogPath: "",
  },
  session: {
    savedSessions: [],
    startedAt: Date.now(),
    sessionId:
      processDeps.env.get("LASSO_SESSION_ID") ?? randomDeps.sessionId(),
    forkedFromSessionId: null,
    hasEnded: false,
    heartbeatTimeout: null,
  },
  conversation: {
    messages: [],
    summaries: [],
    transcript: [],
    toolEditDiffs: [],
    lastUserMessage: null,
  },
  usage: {
    requestInputTokens: {
      value: 0,
      stale: true,
      charLength: 0,
    },
    modelUsageForSpendWindow: {},
    modelUsageForSession: {},
    apiStartTime: null,
    apiEndTime: null,
  },
  content: {
    configErrorMessages: [],
    configWarningMessages: [],
    includeConfigInitMessage: false,
    contextEntries: [],
    contextStr: "",
    globalConfigStr: "",
    localConfigStr: "",
    skillsStr: "",
    skills: [],
    subagentModels: [],
    slashCommands: [],
    batAvailable: false,
  },
  terminal: {
    tempFilePaths: { editor: "", recorder: "", pager: "" },
    bufferedStdoutWhileEditorOpen: "",
    editorInputValue: null,
    editorPaneId: null,
    editorPaneTick: 0,
    isEditorOpen: false,
    tmuxWindowHeight: null,
    isNonBlockingProcessOngoing: false,
    isExecutingUserInput: false,
    isHeadless: false,
    isInitializing: false,
    isReadOnly: false,
    isRecording: false,
    isSilent: false,
    isStdinGateClosed: false,
    isAwaitingMessage: false,
    canErasePromptFence: false,
    stdoutTail: "",
    rl: null,
    loadingStateTimeout: null,
    loadingStateFrameIdx: 0,
  },
  config: {
    model: MISSING,
    baseURL: undefined,
    sdkProvider: defaultConfig.sdkProvider,
    apiKeyEnv: defaultConfig.apiKeyEnv,
    transcriptionSdkProvider: defaultConfig.transcriptionSdkProvider,
    transcriptionApiKeyEnv: defaultConfig.transcriptionApiKeyEnv,
    transcriptionModel: defaultConfig.transcriptionModel,
    transcriptionBaseURL: defaultConfig.transcriptionBaseURL,
    gateway: undefined,
    pricingPerModel: structuredClone(defaultConfig.pricingPerModel),
    contextWindowPerModel: structuredClone(defaultConfig.contextWindowPerModel),
    keymaps: structuredClone(defaultConfig.keymaps),
    skillGlobs: structuredClone(defaultConfig.skillGlobs),
    slashCommandGlobs: structuredClone(defaultConfig.slashCommandGlobs),
    contextFileGlobs: structuredClone(defaultConfig.contextFileGlobs),
    subagentModels: structuredClone(defaultConfig.subagentModels),
    loadingStateFrameDuration: defaultConfig.loadingStateFrameDuration,
    loadingStateFrames: structuredClone(defaultConfig.loadingStateFrames),
    promptPrefix: defaultConfig.promptPrefix,
    suppressConfigWarnings: defaultConfig.suppressConfigWarnings,
    asciiOnly: defaultConfig.asciiOnly,
    suppressStartupDurations: defaultConfig.suppressStartupDurations,
    suppressToolEditDiffs: defaultConfig.suppressToolEditDiffs,
    editOnType: defaultConfig.editOnType,
    editorPaneHeight: defaultConfig.editorPaneHeight,
    dingOnIdle: defaultConfig.dingOnIdle,
    dingCommand: defaultConfig.dingCommand,
    dingDelay: defaultConfig.dingDelay,
    messageQueueDelimiter: defaultConfig.messageQueueDelimiter,
    reasoning: defaultConfig.reasoning,
    mcps: structuredClone(defaultConfig.mcps),
    spendTracking: undefined,
  },
  mcp: {
    clients: {},
    toolSets: {},
    close: () => Promise.resolve([]),
  },
  abortControllers: {
    question: null,
    apiStream: null,
    executeUserInput: null,
    interruptWithEditorContent: null,
    recordProcess: null,
    transcription: null,
  },
});

let state: State = createInitialState();

export const getState = () => state;

export const isQuestionPending = () => state.abortControllers.question !== null;

export const isApiStreamOngoing = () =>
  state.abortControllers.apiStream !== null;

export const shouldOpenEditorOnType = () =>
  state.config.editOnType && state.terminal.isAwaitingMessage;

export const actions = {
  debug: {
    setLog(debugLog: boolean) {
      state.debug.debugLog = debugLog;
    },
    setLogPath(debugLogPath: string) {
      state.debug.debugLogPath = debugLogPath;
    },
  },
  session: {
    setSavedSessions(savedSessions: SavedSession[]) {
      state.session.savedSessions = savedSessions;
    },
    setHasEnded(hasEnded: boolean) {
      state.session.hasEnded = hasEnded;
    },
    setSessionId(sessionId: string) {
      state.session.sessionId = sessionId;
    },
    setStartedAt(startedAt: number) {
      state.session.startedAt = startedAt;
    },
    setForkedFromSessionId(forkedFromSessionId: string | null) {
      state.session.forkedFromSessionId = forkedFromSessionId;
    },
    setHeartbeatTimeout(timeout: ReturnType<typeof setInterval> | null) {
      state.session.heartbeatTimeout = timeout;
    },
  },
  conversation: {
    setSummaries(summaries: ModelSummary[]) {
      state.conversation.summaries = summaries;
    },
    setMessages(messages: ModelMessage[]) {
      state.conversation.messages = messages;
    },
    setTranscript(transcript: TranscriptEntry[]) {
      state.conversation.transcript = transcript;
    },
    appendToolEditDiff(diff: ToolEditDiff) {
      state.conversation.toolEditDiffs.push(diff);
    },
    resetToolEditDiffs() {
      state.conversation.toolEditDiffs = [];
    },
    setLastUserMessage(lastUserMessage: string | null) {
      state.conversation.lastUserMessage = lastUserMessage;
    },
  },
  usage: {
    setRequestInputTokens(tokens: number) {
      state.usage.requestInputTokens.value = tokens;
    },
    setRequestInputTokensStale(tokensStale: boolean) {
      state.usage.requestInputTokens.stale = tokensStale;
    },
    setRequestInputTokensCharLength(charLength: number) {
      state.usage.requestInputTokens.charLength = charLength;
    },
    setModelUsageForSpendWindow(
      modelUsageForSpendWindow: Record<string, ModelUsage[]>,
    ) {
      state.usage.modelUsageForSpendWindow = modelUsageForSpendWindow;
    },
    setModelUsageForSession(
      modelUsageForSession: Record<string, ModelUsage[]>,
    ) {
      state.usage.modelUsageForSession = modelUsageForSession;
    },
    appendToModelUsageForSession(usage: ModelUsage, model: string) {
      state.usage.modelUsageForSession[model] ??= [];

      state.usage.modelUsageForSession[model].push(usage);
    },
    setApiStartTime() {
      const now = process.hrtime.bigint();
      state.usage.apiStartTime = now;
    },
    setApiEndTime() {
      const now = process.hrtime.bigint();
      state.usage.apiEndTime = now;
    },
  },
  content: {
    setSlashCommands(commands: SlashCommand[]) {
      state.content.slashCommands = commands;
    },
    setBatAvailable(batAvailable: boolean) {
      state.content.batAvailable = batAvailable;
    },
    setContextEntries(contextEntries: ContextEntry[]) {
      state.content.contextEntries = contextEntries;
    },
    setContextStr(contextStr: string) {
      state.content.contextStr = contextStr;
    },
    setGlobalConfigStr(globalConfigStr: string) {
      state.content.globalConfigStr = globalConfigStr;
    },
    setLocalConfigStr(localConfigStr: string) {
      state.content.localConfigStr = localConfigStr;
    },
    setAvailableSkillsStr(skillsStr: string) {
      state.content.skillsStr = skillsStr;
    },
    setSkills(skills: Skill[]) {
      state.content.skills = skills;
    },
    appendConfigMessages({
      errors,
      warnings,
    }: {
      errors: string[];
      warnings: string[];
    }) {
      state.content.configErrorMessages.push(...errors);
      state.content.configWarningMessages.push(...warnings);
    },
    appendConfigErrorMessage(message: string) {
      state.content.configErrorMessages.push(message);
    },
    setIncludeConfigInitMessage(includeConfigInitMessage: boolean) {
      state.content.includeConfigInitMessage = includeConfigInitMessage;
    },
    resetConfigErrorMessages() {
      state.content.configErrorMessages = [];
    },
    appendConfigWarningMessage(message: string) {
      state.content.configWarningMessages.push(message);
    },
    resetConfigWarningMessages() {
      state.content.configWarningMessages = [];
    },
  },
  terminal: {
    setTempFilePaths(tempFilePaths: TempFilePaths) {
      state.terminal.tempFilePaths = tempFilePaths;
    },
    setEditorPaneId(editorPaneId: string) {
      state.terminal.editorPaneId = editorPaneId;
    },
    clearEditorPaneId() {
      state.terminal.editorPaneId = null;
    },
    incrementEditorPaneTick() {
      state.terminal.editorPaneTick++;
      return state.terminal.editorPaneTick;
    },
    setIsEditorOpen(isEditorOpen: boolean) {
      state.terminal.isEditorOpen = isEditorOpen;
    },
    setTmuxWindowHeight(tmuxWindowHeight: number | null) {
      state.terminal.tmuxWindowHeight = tmuxWindowHeight;
    },
    setEditorInputValue(value: string | null) {
      assertAtRuntime(value !== "");
      state.terminal.editorInputValue = value;
    },
    appendEditorInputValue(value: string) {
      assertAtRuntime(value !== "");
      const before = state.terminal.editorInputValue;
      const appended = before === null ? value : `${before}${value}`;
      state.terminal.editorInputValue = appended;
    },
    setIsNonBlockingProcessOngoing(isNonBlockingProcessOngoing: boolean) {
      state.terminal.isNonBlockingProcessOngoing = isNonBlockingProcessOngoing;
    },
    setIsExecutingUserInput(isExecutingUserInput: boolean) {
      state.terminal.isExecutingUserInput = isExecutingUserInput;
    },
    setIsSilent(isSilent: boolean) {
      state.terminal.isSilent = isSilent;
    },
    setIsReadOnly(isReadOnly: boolean) {
      state.terminal.isReadOnly = isReadOnly;
    },
    setIsHeadless(isHeadless: boolean) {
      state.terminal.isHeadless = isHeadless;
    },
    setIsInitializing(isInitializing: boolean) {
      state.terminal.isInitializing = isInitializing;
    },
    setIsRecording(isRecording: boolean) {
      state.terminal.isRecording = isRecording;
    },
    setIsAwaitingMessage(isAwaitingMessage: boolean) {
      state.terminal.isAwaitingMessage = isAwaitingMessage;
    },
    closeStdinGate() {
      state.terminal.isStdinGateClosed = true;
    },
    openStdinGate() {
      state.terminal.isStdinGateClosed = false;
    },
    setCanErasePromptFence(canErasePromptFence: boolean) {
      state.terminal.canErasePromptFence = canErasePromptFence;
    },
    appendBufferedStdoutWhileEditorOpen(line: string) {
      state.terminal.bufferedStdoutWhileEditorOpen += line;
    },
    resetBufferedStdoutWhileEditorOpen() {
      state.terminal.bufferedStdoutWhileEditorOpen = "";
    },
    resetStdout() {
      state.terminal.stdoutTail = "";
    },
    appendStdoutTail(line: string) {
      state.terminal.stdoutTail += line;
      state.terminal.stdoutTail = state.terminal.stdoutTail.slice(-2);
    },
    setRl(rl: readline.Interface | null) {
      state.terminal.rl = rl;
    },
    setLoadingStateTimeout(timeout: NodeJS.Timeout | null) {
      state.terminal.loadingStateTimeout = timeout;
    },
    incrementLoadingStateFrameIdx() {
      state.terminal.loadingStateFrameIdx++;
    },
    resetLoadingStateFrameIdx() {
      state.terminal.loadingStateFrameIdx = 0;
    },
  },
  config: {
    setConfig(config: DefaultedConfig) {
      state.config = config;
    },
    setModel(model: string) {
      state.config.model = model;
    },
    setSubagentModels(subagentModels: string[]) {
      state.config.subagentModels = subagentModels;
    },
    setTranscriptionSdkProvider(provider: "google" | "openai") {
      state.config.transcriptionSdkProvider = provider;
    },
    setTranscriptionModel(model: string) {
      state.config.transcriptionModel = model;
    },
    setSdkProvider(sdkProvider: SdkProvider) {
      state.config.sdkProvider = sdkProvider;
    },
    setApiKeyEnv(apiKeyEnv: string) {
      state.config.apiKeyEnv = apiKeyEnv;
    },
    setTranscriptionApiKeyEnv(transcriptionApiKeyEnv: string) {
      state.config.transcriptionApiKeyEnv = transcriptionApiKeyEnv;
    },
    setGateway(gateway: "opencode" | undefined) {
      state.config.gateway = gateway;
    },
    setBaseURL(baseURL: string) {
      state.config.baseURL = baseURL;
    },
    setTranscriptionBaseURL(baseURL: string) {
      state.config.transcriptionBaseURL = baseURL;
    },
    setPricingPerModel(pricing: Record<string, ModelPricing>) {
      state.config.pricingPerModel = pricing;
    },
    setContextWindowPerModel(contextWindowPerModel: Record<string, number>) {
      state.config.contextWindowPerModel = contextWindowPerModel;
    },
    setKeymaps(keymaps: DefaultedConfig["keymaps"]) {
      state.config.keymaps = keymaps;
    },
    setSlashCommandGlobs(
      slashCommandGlobs: DefaultedConfig["slashCommandGlobs"],
    ) {
      state.config.slashCommandGlobs = slashCommandGlobs;
    },
    setContextFileGlobs(contextFileGlobs: DefaultedConfig["contextFileGlobs"]) {
      state.config.contextFileGlobs = contextFileGlobs;
    },
    setSkillGlobs(skillGlobs: DefaultedConfig["skillGlobs"]) {
      state.config.skillGlobs = skillGlobs;
    },
    setLoadingStateFrames(loadingStateFrames: string[]) {
      state.config.loadingStateFrames = loadingStateFrames;
    },
    setLoadingStateFrameDuration(loadingStateFrameDuration: number) {
      state.config.loadingStateFrameDuration = loadingStateFrameDuration;
    },
    setPromptPrefix(promptPrefix: string) {
      state.config.promptPrefix = promptPrefix;
    },
    setSuppressConfigWarnings(suppressConfigWarnings: boolean) {
      state.config.suppressConfigWarnings = suppressConfigWarnings;
    },
    setMessageQueueDelimiter(messageQueueDelimiter: string) {
      state.config.messageQueueDelimiter = messageQueueDelimiter;
    },
    setAsciiOnly(asciiOnly: boolean) {
      state.config.asciiOnly = asciiOnly;
    },
    setSuppressStartupDurations(suppressStartupDurations: boolean) {
      state.config.suppressStartupDurations = suppressStartupDurations;
    },
    setSuppressToolEditDiffs(suppressToolEditDiffs: boolean) {
      state.config.suppressToolEditDiffs = suppressToolEditDiffs;
    },
    setEditOnType(editOnType: boolean) {
      state.config.editOnType = editOnType;
    },
    setEditorPaneHeight(editorPaneHeight: number | null) {
      state.config.editorPaneHeight = editorPaneHeight;
    },
    setDingOnIdle(dingOnIdle: boolean) {
      state.config.dingOnIdle = dingOnIdle;
    },
    setDingCommand(dingCommand: string | null) {
      state.config.dingCommand = dingCommand;
    },
    setDingDelay(dingDelay: number) {
      state.config.dingDelay = dingDelay;
    },
    setReasoning(reasoning: Reasoning) {
      state.config.reasoning = reasoning;
    },
    setMcps(mcps: Record<string, Mcp>) {
      state.config.mcps = mcps;
    },
    setSpendTracking(spendTracking: SpendTracking | undefined) {
      state.config.spendTracking = spendTracking;
    },
  },
  mcp: {
    setClientsAndToolSets(clients: MCPClients, toolSets: MCPToolSets) {
      state.mcp.clients = clients;
      state.mcp.toolSets = toolSets;
      state.mcp.close = async () => {
        const closeResults = await Promise.all(
          Object.entries(clients).map(async ([clientName, client]) => {
            const clientCloseResult = await tryCatchAsync(client.close());
            if (clientCloseResult.ok) return null;
            return { clientName, error: clientCloseResult.error };
          }),
        );
        return closeResults.filter(isExisty);
      };
    },
  },
  abortControllers: {
    setQuestion(controller: AbortController | null) {
      state.abortControllers.question = controller;
    },
    setApiStream(controller: AbortController | null) {
      state.abortControllers.apiStream = controller;
    },
    setExecuteUserInput(controller: AbortController | null) {
      state.abortControllers.executeUserInput = controller;
    },
    setInterruptWithEditorContent(controller: AbortController | null) {
      state.abortControllers.interruptWithEditorContent = controller;
    },
    setTranscription(controller: AbortController | null) {
      state.abortControllers.transcription = controller;
    },
    setRecordProcess(controller: AbortController | null) {
      state.abortControllers.recordProcess = controller;
    },
  },
  resetState() {
    state = createInitialState();
  },
};
