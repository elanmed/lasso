import { actions, getState } from "./state.ts";
import { processDeps, randomDeps } from "./deps.ts";
import {
  print,
  errorWithSpacing,
  printForkHint,
  streamingSupportedWithSpacing,
} from "./printing.ts";
import {
  deleteSessionRecord,
  hasSessionHistory,
  insertSession,
  listSavedSessions,
  listSessionRecords,
  loadSessionHistory,
  sessionIdExists,
  replaceSessionHistory,
  updateSessionHeartbeat,
  type SavedSession,
  type SessionHistory,
  type SessionRecord,
} from "./storage.ts";
import { beginConversation, restoreConversation } from "./conversation.ts";
import { stopAllProcesses } from "./supervisor.ts";

const HEARTBEAT_INTERVAL_MS = 15_000;
const LIVENESS_WINDOW_MS = 60_000;

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  parentSessionId: string | null;
  lastAliveAt: number;
  isAlive: boolean;
  isSelf: boolean;
  prompt: string | null;
  isReadOnly: boolean;
  unreadMailCount: number;
}

export function getParentSessionId() {
  return processDeps.env.get("LASSO_PARENT_SESSION_ID") ?? null;
}

function getSessionPrompt() {
  return processDeps.env.get("LASSO_TASK") ?? null;
}

export function registerSession(sessionId: string) {
  return insertSession({
    sessionId,
    cwd: processDeps.cwd(),
    startedAt: getState().session.startedAt,
    lastAliveAt: Date.now(),
    pid: process.pid,
    parentSessionId: getParentSessionId(),
    forkedFromSessionId: getState().session.forkedFromSessionId,
    prompt: getSessionPrompt(),
    isReadOnly: getState().terminal.isReadOnly,
  });
}

export function startSession() {
  const { sessionId } = getState().session;
  const registeredSessionId =
    processDeps.env.get("LASSO_SESSION_ID") === undefined
      ? adoptFreeSessionId(sessionId)
      : sessionId;
  registerSession(registeredSessionId);
  startHeartbeat(registeredSessionId);

  process.once("exit", () => endSession({ isTyped: false, isExiting: true }));
}

export function forkSession(sourceSessionId: string) {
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

  switchTo({ history, forkedFromSessionId: sourceSessionId });
  actions.usage.setRequestInputTokensStale(true);
  return true;
}

export function startNewSession() {
  switchTo({ history: null, forkedFromSessionId: null });
}

function switchTo({
  history,
  forkedFromSessionId,
}: {
  history: SessionHistory | null;
  forkedFromSessionId: string | null;
}) {
  releaseSession();

  const sessionId = findFreeSessionId(randomDeps.sessionId());
  const startedAt = Date.now();
  if (history !== null) {
    replaceSessionHistory({
      sessionId,
      startedAt,
      messages: history.messages,
      summaries: history.summaries,
      transcript: history.transcript,
    });
  }

  beginSession({
    sessionId,
    startedAt,
    forkedFromSessionId,
    savedSessions: listSavedSessions() ?? [],
  });
  actions.usage.setModelUsageForSession({});
  registerSession(sessionId);
  startHeartbeat(sessionId);

  if (history === null) beginConversation();
  else restoreConversation(history);
}

export function endSession({
  isTyped,
  isExiting,
}: {
  isTyped: boolean;
  isExiting: boolean;
}) {
  const { sessionId } = getState().session;
  if (releaseSession() && isExiting && hasSessionHistory(sessionId) === true) {
    streamingSupportedWithSpacing(isTyped, () => printForkHint());
  }
}

function adoptFreeSessionId(sessionId: string) {
  const freeSessionId = findFreeSessionId(sessionId);
  if (freeSessionId !== sessionId) actions.session.setSessionId(freeSessionId);
  return freeSessionId;
}

function findFreeSessionId(sessionId: string) {
  let candidate = sessionId;
  while (sessionIdExists(candidate) === true) {
    candidate = randomDeps.sessionId();
  }
  return candidate;
}

function releaseSession() {
  const { sessionId, hasEnded } = getState().session;
  if (hasEnded) return false;

  stopHeartbeat();
  markSessionEnded();
  deleteSessionRecord(sessionId);
  stopAllProcesses();
  return true;
}

export function listSessions(): SessionSummary[] | null {
  const records = listSessionRecords();
  if (records === null) return null;

  const now = Date.now();
  const currentSessionId = getState().session.sessionId;
  return records.map((record) =>
    toSessionSummary(record, now, currentSessionId),
  );
}

export function toSessionSummary(
  record: SessionRecord,
  now: number,
  currentSessionId: string,
): SessionSummary {
  return {
    sessionId: record.sessionId,
    cwd: record.cwd,
    parentSessionId: record.parentSessionId,
    lastAliveAt: record.lastAliveAt,
    isAlive: now - record.lastAliveAt < LIVENESS_WINDOW_MS,
    isSelf: record.sessionId === currentSessionId,
    prompt: record.prompt,
    isReadOnly: record.isReadOnly,
    unreadMailCount: record.unreadMailCount,
  };
}

function beginSession({
  sessionId,
  startedAt,
  forkedFromSessionId,
  savedSessions,
}: {
  sessionId: string;
  startedAt: number;
  forkedFromSessionId: string | null;
  savedSessions: SavedSession[];
}) {
  actions.session.setSessionId(sessionId);
  actions.session.setStartedAt(startedAt);
  actions.session.setForkedFromSessionId(forkedFromSessionId);
  actions.session.setHasEnded(false);
  actions.session.setSavedSessions(savedSessions);
}

function markSessionEnded() {
  actions.session.setHasEnded(true);
  actions.session.setHeartbeatTimeout(null);
}

function startHeartbeat(sessionId: string) {
  const timer = setInterval(() => {
    if (updateSessionHeartbeat(sessionId, Date.now())) return;
    stopHeartbeat();
  }, HEARTBEAT_INTERVAL_MS);
  actions.session.setHeartbeatTimeout(timer);
}

function stopHeartbeat() {
  const { heartbeatTimeout } = getState().session;
  if (heartbeatTimeout === null) return;
  clearInterval(heartbeatTimeout);
  actions.session.setHeartbeatTimeout(null);
}
