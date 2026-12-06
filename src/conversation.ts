import type { ModelMessage, ModelSummary, TranscriptEntry } from "./schemas.ts";
import { actions, getState } from "./state.ts";
import {
  deleteSessionHistory,
  insertSessionHistoryMessages,
  replaceSessionHistory,
  replaceSessionMessagesAndSummaries,
  type SessionHistory,
} from "./storage.ts";

export function unsummarizedOf(
  messages: ModelMessage[],
  summaries: ModelSummary[],
): ModelMessage[] {
  return messages.slice(summaries.length);
}

export function getUnsummarizedMessages(): ModelMessage[] {
  const { messages, summaries } = getState().conversation;
  return unsummarizedOf(messages, summaries);
}

export function projectSummaries(summaries: ModelSummary[]): ModelMessage[] {
  return summaries.map(({ compacted }) => ({
    content: compacted,
    role: "assistant",
  }));
}

export function appendConversation({
  messages,
  transcript,
}: {
  messages: ModelMessage[];
  transcript: TranscriptEntry[];
}): boolean {
  const { sessionStartDate, sessionId } = getState().session;
  const conversation = getState().conversation;
  const allMessages = [...conversation.messages, ...messages];
  const allTranscript = [...conversation.transcript, ...transcript];

  const isOk = conversation.hasPersistedHistory
    ? insertSessionHistoryMessages({
        sessionStartDate,
        sessionId,
        messages,
        transcript,
      })
    : replaceSessionHistory({
        sessionStartDate,
        sessionId,
        messages: allMessages,
        summaries: conversation.summaries,
        transcript: allTranscript,
      });

  actions.conversation.setMessages(allMessages);
  actions.conversation.setTranscript(allTranscript);
  if (isOk) actions.conversation.setHasPersistedHistory(true);
  return isOk;
}

export function compactConversation({
  messages,
  summaries,
}: {
  messages: ModelMessage[];
  summaries: ModelSummary[];
}): boolean {
  const { sessionStartDate, sessionId } = getState().session;
  const isOk = replaceSessionMessagesAndSummaries({
    sessionStartDate,
    sessionId,
    messages,
    summaries,
  });

  actions.conversation.setMessages(messages);
  actions.conversation.setSummaries(summaries);
  if (isOk) actions.conversation.setHasPersistedHistory(true);
  return isOk;
}

export function resetConversation(): boolean {
  const isOk = deleteSessionHistory(getState().session.sessionStartDate);

  actions.conversation.setMessages([]);
  actions.conversation.setSummaries([]);
  actions.conversation.setTranscript([]);
  actions.conversation.setHasPersistedHistory(false);
  return isOk;
}

export function beginConversation() {
  actions.conversation.setMessages([]);
  actions.conversation.setSummaries([]);
  actions.conversation.setTranscript([]);
  actions.conversation.setHasPersistedHistory(false);
}

export function restoreConversation({
  messages,
  summaries,
  transcript,
}: SessionHistory): void {
  actions.conversation.setMessages(messages);
  actions.conversation.setSummaries(summaries);
  actions.conversation.setTranscript(transcript);
  actions.conversation.setHasPersistedHistory(false);
}
