import { getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import {
  insertSession,
  listSessionRecords,
  updateSessionHeartbeat,
  type SessionRecord,
} from "./storage.ts";

const HEARTBEAT_INTERVAL_MS = 15_000;
const LIVENESS_WINDOW_MS = 60_000;

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  parentSessionId: string | null;
  lastAliveAt: number;
  isAlive: boolean;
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
    startedAt: getState().session.sessionStartDate,
    lastAliveAt: Date.now(),
    pid: process.pid,
    parentSessionId: getParentSessionId(),
    prompt: getSessionPrompt(),
    isReadOnly: getState().terminal.isReadOnly,
  });
}

export function listSessions(): SessionSummary[] | null {
  const records = listSessionRecords();
  if (records === null) return null;

  const now = Date.now();
  return records.map((record) => toSessionSummary(record, now));
}

export function toSessionSummary(
  record: SessionRecord,
  now: number,
): SessionSummary {
  return {
    sessionId: record.sessionId,
    cwd: record.cwd,
    parentSessionId: record.parentSessionId,
    lastAliveAt: record.lastAliveAt,
    isAlive: now - record.lastAliveAt < LIVENESS_WINDOW_MS,
    prompt: record.prompt,
    isReadOnly: record.isReadOnly,
    unreadMailCount: record.unreadMailCount,
  };
}

export function startSessionHeartbeat(sessionId: string) {
  const timer = setInterval(() => {
    if (updateSessionHeartbeat(sessionId, Date.now())) return;

    clearInterval(timer);
  }, HEARTBEAT_INTERVAL_MS);

  return () => {
    clearInterval(timer);
  };
}
