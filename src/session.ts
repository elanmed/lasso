import { join, basename, extname } from "node:path";
import {
  getShortId,
  tryCatchAsync,
  getMessageFromError,
  tryCatch,
} from "./utils.ts";
import { actions, getState } from "./state.ts";
import { fsDeps } from "./deps.ts";
import { getWebpagesDir } from "./paths.ts";
import { print, errorWithSpacing } from "./printing.ts";
import {
  loadSessionHistory,
  replaceSessionHistory,
  type SessionHistory,
} from "./storage.ts";
import { beginConversation, restoreConversation } from "./conversation.ts";
import { beginSession, endSession } from "./sessions.ts";

export function forkSession({
  sourceSessionId,
  isTyped,
}: {
  sourceSessionId: string;
  isTyped: boolean;
}) {
  const conversation = getState().conversation;
  const history: SessionHistory | null =
    sourceSessionId === getState().session.sessionId
      ? {
          messages: conversation.messages,
          summaries: conversation.summaries,
          transcript: conversation.transcript,
        }
      : loadSessionHistory(sourceSessionId);
  if (history === null) {
    errorWithSpacing(() => {
      print.error(`No conversation found with session id: ${sourceSessionId}`);
    });
    return false;
  }

  endSession({ isTyped });
  const sessionId = getShortId();
  const startedAt = Date.now();
  const isPersisted = replaceSessionHistory({
    sessionId,
    startedAt,
    messages: history.messages,
    summaries: history.summaries,
    transcript: history.transcript,
  });
  beginSession({ sessionId, startedAt, forkedFromSessionId: sourceSessionId });
  restoreConversation(history);
  if (isPersisted) actions.conversation.setHasPersistedHistory(true);
  actions.usage.setRequestInputTokensStale(true);
  return true;
}

export function startNewSession({ isTyped }: { isTyped: boolean }) {
  endSession({ isTyped });
  beginSession({
    sessionId: getShortId(),
    startedAt: Date.now(),
    forkedFromSessionId: null,
  });
  beginConversation();
}

export async function deleteExpiredWebpageFiles() {
  const webpagesDir = getWebpagesDir();
  const webpagesDirExistsResult = tryCatch(() =>
    fsDeps.existsSync(webpagesDir),
  );
  if (!webpagesDirExistsResult.ok) {
    print.error(
      `Failed to check if ${webpagesDir} exists. Error: ${getMessageFromError(webpagesDirExistsResult.error)}`,
    );
    return;
  }
  if (!webpagesDirExistsResult.value) return;

  interface WebpageFileInfo {
    absolutePath: string;
    timestampMs: number;
  }

  const webpageFiles: WebpageFileInfo[] = [];
  const readdirResult = await tryCatchAsync(fsDeps.readdir(webpagesDir));
  if (!readdirResult.ok) {
    print.error(
      `Failed to read ${webpagesDir}. Error: ${getMessageFromError(readdirResult.error)}`,
    );
    return;
  }
  for (const name of readdirResult.value) {
    const fullPath = join(webpagesDir, name);
    const statResult = await tryCatchAsync(fsDeps.stat(fullPath));
    if (!statResult.ok) continue;
    if (!statResult.value.isFile()) continue;

    const fileName = basename(name, extname(name));
    const parts = fileName.split("-");
    const lastPart = parts.at(-1);
    if (lastPart === undefined) continue;

    const timestampMs = Number(lastPart);
    if (Number.isNaN(timestampMs)) continue;

    if (extname(name) !== ".md") continue;

    webpageFiles.push({
      absolutePath: fullPath,
      timestampMs,
    });
  }

  for (const { absolutePath, timestampMs } of webpageFiles) {
    const oneDay = 1_000 * 60 * 60 * 24;
    if (timestampMs + oneDay < Date.now()) {
      await tryCatchAsync(fsDeps.unlink(absolutePath));
    }
  }
}
