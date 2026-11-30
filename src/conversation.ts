import { fsDeps } from "./deps.ts";
import { getSessionDir } from "./paths.ts";
import { print } from "./printing.ts";
import type {
  ModelMessage,
  ModelSummary,
  SessionFile,
  TranscriptEntry,
} from "./schemas.ts";
import { actions, getState } from "./state.ts";
import {
  getMessageFromError,
  stringify,
  tryCatch,
  tryCatchAsync,
} from "./utils.ts";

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

async function persist(): Promise<boolean> {
  const { messages, summaries, transcript } = getState().conversation;
  const sessionFile: SessionFile = { messages, summaries, transcript };
  const sessionFilePath = getState().session.sessionFilePath;
  const sessionDir = getSessionDir();

  const sessionDirExistsResult = tryCatch(() => fsDeps.existsSync(sessionDir));
  if (!sessionDirExistsResult.ok) {
    print.error(
      `Failed to check if ${sessionDir} exists. Error: ${getMessageFromError(sessionDirExistsResult.error)}`,
    );
    return false;
  }
  if (!sessionDirExistsResult.value) {
    const mkdirResult = await tryCatchAsync(
      fsDeps.mkdir(sessionDir, { recursive: true }),
    );
    if (!mkdirResult.ok) {
      print.error(`Failed to create the directory: ${sessionDir}`);
      return false;
    }
  }

  const sessionFileStr = stringify(sessionFile, { space: 0 });
  const parseResult = tryCatch(() => {
    JSON.parse(sessionFileStr);
  });
  if (!parseResult.ok) {
    print.error("Failed to stringify the session file");
    return false;
  }

  const writeResult = await tryCatchAsync(
    fsDeps.writeFile(sessionFilePath, sessionFileStr),
  );
  if (!writeResult.ok) {
    print.error(`Failed to write the session file to ${sessionFilePath}`);
    return false;
  }
  return true;
}

export async function appendConversation({
  messages,
  transcript,
}: {
  messages: ModelMessage[];
  transcript: TranscriptEntry[];
}): Promise<boolean> {
  const conversation = getState().conversation;
  actions.conversation.setMessages([...conversation.messages, ...messages]);
  actions.conversation.setTranscript([
    ...conversation.transcript,
    ...transcript,
  ]);
  return await persist();
}

export async function compactConversation({
  messages,
  summaries,
}: {
  messages: ModelMessage[];
  summaries: ModelSummary[];
}): Promise<boolean> {
  actions.conversation.setMessages(messages);
  actions.conversation.setSummaries(summaries);
  return await persist();
}

export async function resetConversation(): Promise<boolean> {
  actions.conversation.setMessages([]);
  actions.conversation.setSummaries([]);
  actions.conversation.setTranscript([]);
  return await persist();
}

export function restoreConversation({
  messages,
  summaries,
  transcript,
}: SessionFile): void {
  actions.conversation.setMessages(messages);
  actions.conversation.setSummaries(summaries);
  actions.conversation.setTranscript(transcript);
}
