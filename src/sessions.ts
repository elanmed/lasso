import { actions, getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import {
  deleteSessionRecord,
  hasSessionHistory,
  insertSession,
  listSavedSessions,
  listSessionRecords,
  updateSessionHeartbeat,
  type SessionRecord,
} from "./storage.ts";
import { printForkHint, streamingSupportedWithSpacing } from "./printing.ts";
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

export function startSession(sessionId: string) {
  registerSession(sessionId);
  startSessionHeartbeat(sessionId);
}

export function beginSession({
  sessionId,
  startedAt,
  forkedFromSessionId,
}: {
  sessionId: string;
  startedAt: number;
  forkedFromSessionId: string | null;
}) {
  actions.session.setSessionId(sessionId);
  actions.session.setStartedAt(startedAt);
  actions.session.setForkedFromSessionId(forkedFromSessionId);
  actions.session.setHasEnded(false);
  actions.session.setSavedSessions(listSavedSessions() ?? []);
  actions.usage.setModelUsageForSession({});
  startSession(sessionId);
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

export function startSessionHeartbeat(sessionId: string) {
  const timer = setInterval(() => {
    if (updateSessionHeartbeat(sessionId, Date.now())) return;

    clearInterval(timer);
    actions.session.setHeartbeatTimeout(null);
  }, HEARTBEAT_INTERVAL_MS);
  actions.session.setHeartbeatTimeout(timer);

  return () => {
    clearInterval(timer);
    actions.session.setHeartbeatTimeout(null);
  };
}

export function endSession({
  isTyped,
  isExiting,
}: {
  isTyped: boolean;
  isExiting: boolean;
}) {
  const { sessionId, hasEnded, heartbeatTimeout } = getState().session;
  if (hasEnded) return;
  actions.session.setHasEnded(true);

  if (heartbeatTimeout !== null) {
    clearInterval(heartbeatTimeout);
    actions.session.setHeartbeatTimeout(null);
  }
  deleteSessionRecord(sessionId);
  stopAllProcesses();

  if (isExiting && hasSessionHistory(sessionId) === true) {
    streamingSupportedWithSpacing(isTyped, () => printForkHint());
  }
}
