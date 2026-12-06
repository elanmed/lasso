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
import { loadSessionHistory } from "./storage.ts";
import { beginConversation, restoreConversation } from "./conversation.ts";
import { beginSession, endSession, isSessionAlive } from "./sessions.ts";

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

  if (isSessionAlive(sessionId)) {
    print.error(
      `Session ${String(sessionStartDate)} is running as ${sessionId}`,
    );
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

  endSession({ isTyped });
  beginSession({ sessionId, sessionStartDate });
  restoreConversation(history);
  actions.usage.setRequestInputTokensStale(true);
  return true;
}

export function startNewSession({ isTyped }: { isTyped: boolean }) {
  endSession({ isTyped });
  beginSession({ sessionId: getShortId(), sessionStartDate: Date.now() });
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
    if (timestampMs + oneDay < getState().session.sessionStartDate) {
      await tryCatchAsync(fsDeps.unlink(absolutePath));
    }
  }
}
