import { z } from "zod";
import { aiDeps } from "./deps.ts";
import { actions, getState } from "./state.ts";
import {
  getMessageFromError,
  isAbortError,
  markdownFence,
  removeMediaReplacer,
  stringify,
  tryCatchAsync,
  getUnicodeChar,
} from "./utils.ts";
import { assertAtBuildtime } from "./asserts.ts";
import {
  getConversationSummaryPrompt,
  getMergeSummariesPrompt,
} from "./prompts.ts";
import {
  maxTokenCountPerSummary,
  type ModelMessage,
  type ModelSummary,
} from "./schemas.ts";
import { print } from "./printing.ts";
import { getLanguageModel, getBaseProviderOptions } from "./config.ts";
import { appendModelUsage } from "./usage.ts";
import {
  compactConversation,
  projectSummaries,
  unsummarizedOf,
} from "./conversation.ts";
import {
  compactTriggerRatio,
  getDefaultedContextWindow,
  getMaxNumberSummaries,
  getRequestInputOverheadStr,
  getRequestInputOverheadTokensApprox,
  maxCharCountPerSummary,
  orApproxTokens,
  rawTailRatio,
  resolveRequestInputTokens,
  strToApproxTokens,
} from "./tokens.ts";
import { timeoutSettings } from "./tools.ts";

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
      providerOptions: getBaseProviderOptions(),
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
  messageChunk: ModelMessage[];
  abortSignal: AbortSignal;
}) {
  const compactPrompt = getConversationSummaryPrompt({
    targetCharLen: maxCharCountPerSummary,
    conversation: markdownFence(
      "json",
      messageChunk.map(stringifyMessage).join("\n"),
    ),
  });

  const generateTextResult = await tryCatchAsync(
    aiDeps.generateText({
      model: getLanguageModel(getState().config.model),
      messages: [{ content: compactPrompt, role: "user" }],
      stopWhen: aiDeps.isLoopFinished(),
      abortSignal,
      timeout: timeoutSettings,
      providerOptions: getBaseProviderOptions(),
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

export async function summarizeConversation({
  messages,
  summaries,
  abortSignal,
}: {
  messages: ModelMessage[];
  summaries: ModelSummary[];
  abortSignal: AbortSignal;
}): Promise<CompactionResult | null> {
  const unsummarizedMessages = unsummarizedOf(messages, summaries);

  const messagesToCompact = unsummarizedMessages.slice(
    0,
    getRawTailStartIndex(unsummarizedMessages),
  );

  const chunks = splitMessagesToCompact(messagesToCompact);
  if (chunks.length === 0) return null;

  print.info("Compacting" + getUnicodeChar("…", getState().config.asciiOnly));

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
    messages: [...projectSummaries(workingSummaries), ...remainingMessages],
  };
}

function applyCompaction({ messages, summaries }: CompactionResult) {
  compactConversation({ messages, summaries });

  const remainingMessagesStr = stringify(unsummarizedOf(messages, summaries), {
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

export async function maybeCompact({
  userInput,
  abortSignal,
}: {
  userInput: string;
  abortSignal: AbortSignal;
}) {
  if (abortSignal.aborted) return;

  const nextInputTokens =
    resolveRequestInputTokens() + strToApproxTokens(userInput);
  if (nextInputTokens / getDefaultedContextWindow() <= compactTriggerRatio) {
    return;
  }

  const compacted = await summarizeConversation({
    messages: getState().conversation.messages,
    summaries: getState().conversation.summaries,
    abortSignal,
  });
  if (compacted !== null) applyCompaction(compacted);
}

function getRawTailStartIndex(messages: ModelMessage[]): number {
  const tailTokenTarget = rawTailRatio * getDefaultedContextWindow();
  let startIndex = 0;
  let tailTokens = 0;

  for (let idx = messages.length - 1; idx >= 0; idx--) {
    const message = messages[idx];
    assertAtBuildtime(message !== undefined);

    tailTokens += strToApproxTokens(stringifyMessage(message));
    if (message.role !== "user") continue;

    startIndex = idx;
    if (tailTokens >= tailTokenTarget) break;
  }

  return startIndex;
}

function stringifyMessage(message: ModelMessage) {
  return stringify(message, { replacer: removeMediaReplacer, space: 0 });
}

const toolCallPartSchema = z.looseObject({ type: z.literal("tool-call") });

function isToolCallMessage(message: ModelMessage) {
  return (
    message.role === "assistant" &&
    Array.isArray(message.content) &&
    message.content.some(
      (part: unknown) => toolCallPartSchema.safeParse(part).success,
    )
  );
}

function getMessageUnits(messages: ModelMessage[]): ModelMessage[][] {
  const units: ModelMessage[][] = [];
  let idx = 0;

  while (idx < messages.length) {
    const message = messages[idx];
    assertAtBuildtime(message !== undefined);

    const unit = [message];
    idx += 1;

    if (isToolCallMessage(message)) {
      let nextMessage = messages[idx];
      while (nextMessage?.role === "tool") {
        unit.push(nextMessage);
        idx += 1;
        nextMessage = messages[idx];
      }
    }

    units.push(unit);
  }

  return units;
}

export function splitMessagesToCompact(
  messagesToCompact: ModelMessage[],
): ModelMessage[][] {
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

  const chunks: ModelMessage[][] = [];
  let currChunk: ModelMessage[] = [];
  let tokenCount = 0;

  for (const unit of getMessageUnits(messagesToCompact)) {
    const unitTokens = unit.reduce(
      (accum, message) => accum + strToApproxTokens(stringifyMessage(message)),
      0,
    );

    if (
      tokenCount + unitTokens > availableTokensToCompact &&
      currChunk.length > 0
    ) {
      chunks.push(currChunk);
      currChunk = [];
      tokenCount = 0;
    }

    currChunk.push(...unit);
    tokenCount += unitTokens;
  }

  if (currChunk.length > 0) {
    chunks.push(currChunk);
  }

  return chunks;
}
