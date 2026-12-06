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
import { listSavedSessions, loadSessionHistory } from "./storage.ts";
import { beginConversation, restoreConversation } from "./conversation.ts";
import { endSession, isSessionAlive, startSession } from "./sessions.ts";

export function switchToSession({
  sessionStartDate,
  sessionId,
  isTyped,
}: {
  sessionStartDate: number;
  sessionId: string;
  isTyped: boolean;
}) {
  if (sessionStartDate === getState().session.sessionStartDate) {
    print.error(`Already in session ${String(sessionStartDate)}`);
    return false;
  }

  const history = loadSessionHistory(sessionStartDate);
  if (history === null) {
    errorWithSpacing(() => {
      print.error(
        `No conversation found with session start date: ${String(sessionStartDate)}`,
      );
    });
    return false;
  }

  if (isSessionAlive(sessionId)) {
    print.error(
      `Session ${String(sessionStartDate)} is running as ${sessionId}`,
    );
    return false;
  }

  endSession({ isTyped });
  actions.session.setSessionId(sessionId);
  actions.session.setSessionStartDate(sessionStartDate);
  actions.session.setHasEnded(false);
  actions.session.setHeartbeatTimeout(null);
  actions.session.setSavedSessions(listSavedSessions() ?? []);
  restoreConversation(history);
  actions.usage.setRequestInputTokensStale(true);
  startSession();
  return true;
}

export function startNewSession({ isTyped }: { isTyped: boolean }) {
  endSession({ isTyped });

  actions.session.setSessionId(getShortId());
  actions.session.setSessionStartDate(Date.now());
  actions.session.setHasEnded(false);
  actions.session.setHeartbeatTimeout(null);
  actions.session.setSavedSessions(listSavedSessions() ?? []);
  beginConversation();
  startSession();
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
    if (timestampMs + oneDay < getState().session.sessionStartDate) {
      await tryCatchAsync(fsDeps.unlink(absolutePath));
    }
  }
}
