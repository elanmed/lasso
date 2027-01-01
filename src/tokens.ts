import { removeMediaReplacer, decimalToPercent, stringify } from "./utils.ts";
import {
  getState,
  isModelInvocableSkill,
  type ContextEntrySource,
  type SkillSource,
} from "./state.ts";
import { getMainAgentPrompt, getSubagentPrompt } from "./prompts.ts";
import { getParentSessionId } from "./sessions.ts";
import {
  dedicatedSummaryRatio,
  maxTokenCountPerSummary,
  type ModelMessage,
} from "./schemas.ts";
import { print } from "./printing.ts";
import { getActiveHarnessTools, stringifyTools } from "./tools.ts";

function charLenToApproxTokens(charLen: number) {
  const { requestInputTokens } = getState().usage;
  if (
    requestInputTokens.stale ||
    requestInputTokens.value === 0 ||
    requestInputTokens.charLength === 0
  ) {
    return Math.floor(charLen / 3);
  }

  const tokensPerChar =
    requestInputTokens.value / requestInputTokens.charLength;
  return Math.floor(charLen * tokensPerChar);
}

export function strToApproxTokens(str: string) {
  return charLenToApproxTokens(str.length);
}

export function formatTokenCountAside(str: string) {
  return `_(${strToApproxTokens(str).toLocaleString()} tokens)_`;
}

export function formatTokenRangeAside(start: string, end: string) {
  return `_(${strToApproxTokens(start).toLocaleString()}-${strToApproxTokens(end).toLocaleString()} tokens)_`;
}

export function approxTokensToCharLen(tokenCount: number) {
  return 3 * tokenCount;
}

export function orApproxTokens(value: number | undefined, text: string) {
  return value ?? strToApproxTokens(text);
}

export function getApproxTokensFromMessages(messages: ModelMessage[]) {
  return strToApproxTokens(stringifyMessages(messages));
}

export function stringifyMessages(messages: ModelMessage[]) {
  return stringify(messages, { replacer: removeMediaReplacer, space: 0 });
}

function getSystemPrompt() {
  const { mcp, config, terminal } = getState();
  const parentSessionId = getParentSessionId();
  if (parentSessionId === null) {
    return getMainAgentPrompt({
      mcpClients: mcp.clients,
      subagentModels: config.subagentModels,
    });
  }
  return getSubagentPrompt({
    access: terminal.isReadOnly ? "read-only" : "read-write",
    mcpClients: mcp.clients,
    parentSessionId,
  });
}

export function getSystemContent() {
  const { content } = getState();
  return [getSystemPrompt(), content.contextStr, content.skillsStr].join(
    "\n\n",
  );
}

export function getToolsContentStr() {
  return stringifyTools();
}

export const compactTriggerRatio = 0.95;

export const rawTailRatio = 0.15;

export const dedicatedRequestInputOverheadRatio =
  compactTriggerRatio - dedicatedSummaryRatio;

export const defaultContextWindow = 128_000;

export const maxCharCountPerSummary = approxTokensToCharLen(
  maxTokenCountPerSummary,
);

export function getDefaultedContextWindow() {
  const { model, contextWindowPerModel } = getState().config;
  return contextWindowPerModel[model] ?? defaultContextWindow;
}

export function getMaxNumberSummaries() {
  const contextWindow = getDefaultedContextWindow();
  const allSummariesTokenCount = dedicatedSummaryRatio * contextWindow;
  return Math.floor(allSummariesTokenCount / maxTokenCountPerSummary);
}

export function getRequestInputOverheadTokensApprox() {
  return strToApproxTokens(getRequestInputOverheadStr());
}

export function getRequestInputOverheadStr() {
  return getSystemContent() + stringifyTools();
}

export function printLargeContextOverheadWarning() {
  const contextWindow = getDefaultedContextWindow();

  const requestInputOverheadTokensApprox =
    getRequestInputOverheadTokensApprox();

  const requestInputOverheadRatio =
    requestInputOverheadTokensApprox / contextWindow;
  if (requestInputOverheadRatio >= dedicatedRequestInputOverheadRatio) {
    print.warning(
      `The current set of context, skills, and tools is ${decimalToPercent(requestInputOverheadRatio)} of the ${contextWindow.toLocaleString()} token context window!

Lasso reserves ${decimalToPercent(dedicatedSummaryRatio)} of the context window for compacted summaries with the assumption that at most ${decimalToPercent(dedicatedRequestInputOverheadRatio)} of the context window will be used for input overhead. As is, the input overhead is large enough to break this assumption and, along with any user messages, may breach the llm's context window and cause API calls to be rejected. Consider converting some of your context to skills and minimizing MCP servers.`,
    );
  }
}

export function getApproxRequestInputTokens(
  conversationMessages: ModelMessage[] = getState().conversation.messages,
) {
  return (
    getApproxTokensFromMessages(conversationMessages) +
    getRequestInputOverheadTokensApprox()
  );
}

export function getRequestInputCharLength() {
  return (
    stringifyMessages(getState().conversation.messages).length +
    getRequestInputOverheadStr().length
  );
}

export function resolveRequestInputTokens() {
  const { stale, value } = getState().usage.requestInputTokens;
  if (stale) {
    return getApproxRequestInputTokens(getState().conversation.messages);
  }
  return value;
}

interface AreaTokens {
  total: number;
  origins: Record<string, number>;
}

interface TokensByArea {
  messages: AreaTokens;
  context: AreaTokens;
  tools: AreaTokens;
  basePrompt: AreaTokens;
  skills: AreaTokens;
}

type TokenArea = keyof TokensByArea;

const tokenAreaToPrettyName: Record<TokenArea, string> = {
  basePrompt: "Base system prompt",
  context: "Context files",
  messages: "Chat messages",
  skills: "Skill descriptions",
  tools: "Harness and MCP tools",
};

interface TokenOrigin<TSource extends string> {
  source: TSource;
  label: string;
}

interface TokenOriginItem<TSource extends string> {
  source: TSource;
  text: string;
}

type OriginTokenCount = [string, number];

const contextOrigins: TokenOrigin<ContextEntrySource>[] = [
  { source: "cwd", label: "AGENTS.md (cwd)" },
  { source: "global", label: "Global AGENTS.md" },
  { source: "glob", label: "Context globs" },
];

const skillOrigins: TokenOrigin<SkillSource>[] = [
  { source: "local", label: "Skills (local)" },
  { source: "global", label: "Skills (global)" },
  { source: "glob", label: "Skill globs" },
  { source: "agent-context", label: "Agent context files" },
];

function createValueAreaTokens(tokens: number): AreaTokens {
  return { total: Math.round(tokens), origins: {} };
}

function createAreaTokens(origins: OriginTokenCount[]): AreaTokens {
  const originTokens: Record<string, number> = {};
  let total = 0;
  for (const [origin, tokens] of origins) {
    const rounded = Math.round(tokens);
    originTokens[origin] = rounded;
    total += rounded;
  }
  return { total, origins: originTokens };
}

function createOriginAreaTokens<TSource extends string>(
  origins: TokenOrigin<TSource>[],
  items: TokenOriginItem<TSource>[],
) {
  const areaOrigins: OriginTokenCount[] = [];
  for (const { source, label } of origins) {
    let charLength = 0;
    for (const item of items) {
      if (item.source === source) charLength += item.text.length;
    }
    areaOrigins.push([label, charLenToApproxTokens(charLength)]);
  }
  return createAreaTokens(areaOrigins);
}

function getContextTokens() {
  const items = getState().content.contextEntries.map((entry) => ({
    source: entry.source,
    text: entry.content,
  }));
  return createOriginAreaTokens(contextOrigins, items);
}

function getSkillTokens() {
  const items = getState()
    .content.skills.filter(isModelInvocableSkill)
    .map((skill) => ({ source: skill.source, text: skill.description }));
  return createOriginAreaTokens(skillOrigins, items);
}

function getToolSetCharLength(toolSet: object) {
  let charLength = 0;
  for (const [name, tool] of Object.entries(toolSet)) {
    charLength +=
      stringify(name, { space: 0 }).length +
      1 +
      stringify(tool, { space: 0 }).length;
  }
  return charLength;
}

function getToolsTokens() {
  const { config, mcp } = getState();
  const origins: OriginTokenCount[] = [
    [
      "Harness",
      charLenToApproxTokens(getToolSetCharLength(getActiveHarnessTools())),
    ],
  ];
  for (const serverName of Object.keys(config.mcps)) {
    const toolSet = mcp.toolSets[serverName] ?? {};
    origins.push([
      `MCP ${serverName}`,
      charLenToApproxTokens(getToolSetCharLength(toolSet)),
    ]);
  }
  return createAreaTokens(origins);
}

export function getPrettyTokensByArea() {
  const tokensByArea = getTokensByArea();
  const lines: string[] = [];
  for (const area of Object.keys(tokensByArea) as TokenArea[]) {
    const value = tokensByArea[area];
    lines.push(
      `- ${tokenAreaToPrettyName[area]}: ${value.total.toLocaleString()}`,
    );
    for (const [origin, tokens] of Object.entries(value.origins)) {
      if (tokens === 0) continue;
      lines.push(`  - ${origin}: ${tokens.toLocaleString()}`);
    }
  }
  return lines.join("\n");
}

export function getTokensByArea(): TokensByArea {
  return {
    messages: createValueAreaTokens(
      getApproxTokensFromMessages(getState().conversation.messages),
    ),
    context: getContextTokens(),
    tools: getToolsTokens(),
    basePrompt: createValueAreaTokens(strToApproxTokens(getSystemPrompt())),
    skills: getSkillTokens(),
  };
}

export function getPrettyContextWindowUsage() {
  const contextWindow = getDefaultedContextWindow();

  const inputTokens = resolveRequestInputTokens();

  const inputRatio = inputTokens / contextWindow;
  return `${decimalToPercent(inputRatio, { precision: 3 })} of context window`;
}
