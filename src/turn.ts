import { type ModelMessage as AiModelMessage } from "ai";
import { actions, getState } from "./state.ts";
import { aiDeps } from "./deps.ts";
import {
  getMessageFromError,
  isAbortError,
  stringify,
  tryCatchAsync,
} from "./utils.ts";
import { assertAtBuildtime } from "./asserts.ts";
import {
  getUnicodeChar,
  print,
  startLoadingState,
  stopLoadingState,
} from "./printing.ts";
import { appendConversation } from "./conversation.ts";
import { interruptContent } from "./schemas.ts";
import { getLanguageModel, getTurnProviderOptions } from "./config.ts";
import { appendModelUsage } from "./usage.ts";
import {
  getApproxRequestInputTokens,
  getRequestInputCharLength,
  getSystemContent,
  orApproxTokens,
} from "./tokens.ts";
import {
  createToolCallDiffer,
  getBaseAgentTools,
  getDeclaredFilePaths,
  presentToolCall,
  settleToolCall,
  timeoutSettings,
} from "./tools.ts";
import { isApiStreamCancelledForSteering } from "./commands.ts";
import { maybeCompact } from "./compaction.ts";
import { stageMail } from "./inbox.ts";
import { reportChangedFiles, reportFailed, reportFinished } from "./mail.ts";

export async function runTurn(
  userInput: string | null,
): Promise<string | null> {
  const toolCallDiffer = createToolCallDiffer();
  const systemContent = getSystemContent();
  const changedFilePaths = new Set<string>();

  actions.conversation.resetToolEditDiffs();
  actions.usage.setApiStartTime();

  const abortController = new AbortController();
  actions.abortControllers.setApiStream(abortController);

  startLoadingState();
  if (userInput !== null) {
    appendUserMessage(userInput);
    actions.conversation.setLastUserMessage(userInput);
  }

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
        await presentToolCall(toolCall, { toolCallDiffer });
      },
      onToolExecutionEnd: async ({ toolCall, toolOutput }) => {
        await settleToolCall(
          { ...toolCall, succeeded: toolOutput.type === "tool-result" },
          { toolCallDiffer },
        );
        if (getState().terminal.isReadOnly) return;
        for (const filePath of getDeclaredFilePaths(toolCall)) {
          changedFilePaths.add(filePath);
        }
      },
      onStepEnd: ({ usage, text, response }) => {
        appendModelUsage(usage);

        appendConversation({
          messages: response.messages,
          transcript:
            text === ""
              ? []
              : [{ message: text, role: "assistant", timestamp: Date.now() }],
        });

        const stepInputTokens =
          usage.inputTokens ?? getApproxRequestInputTokens();
        const stepOutputTokens = orApproxTokens(usage.outputTokens, text);

        actions.usage.setRequestInputTokens(stepInputTokens + stepOutputTokens);
        actions.usage.setRequestInputTokensCharLength(
          getRequestInputCharLength(),
        );
        actions.usage.setRequestInputTokensStale(false);

        reportChangedFiles([...changedFilePaths]);
        changedFilePaths.clear();
      },
      // NOTE: usage isn't provided on error, can't be accounted for
      onStepError: ({ error }) => {
        if (!isAbortError(error)) return;

        const message: AiModelMessage = {
          role: "assistant",
          content: interruptContent,
        };
        appendConversation({
          messages: [message],
          transcript: [
            {
              message: interruptContent,
              role: "assistant",
              timestamp: Date.now(),
            },
          ],
        });
      },
      prepareStep: async ({ stepNumber }) => {
        const mailText = stageMail(getState().session.sessionId);
        if (mailText !== null) appendUserMessage(mailText);

        await maybeCompact({
          userInput: stepNumber === 0 && userInput !== null ? userInput : "",
          abortSignal: abortController.signal,
        });
        return {
          messages: getState().conversation.messages as AiModelMessage[],
        };
      },
      providerOptions: getTurnProviderOptions(),
    }),
  );

  stopLoadingState();
  actions.abortControllers.setApiStream(null);
  actions.usage.setApiEndTime();

  if (!generateTextResult.ok) {
    reportFailed(generateTextResult.error);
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

  const text = generateTextResult.value.text;
  reportFinished(text);
  return text;
}

function appendUserMessage(content: string) {
  const userMessage: AiModelMessage = { role: "user", content };
  appendConversation({ messages: [userMessage], transcript: [] });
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
