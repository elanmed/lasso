import { getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import {
  deleteSessionRecord,
  insertSession,
  listSessionRecords,
  setLastReadMailId,
  updateSessionHeartbeat,
} from "./storage.ts";

const HEARTBEAT_INTERVAL_MS = 15_000;
const LIVENESS_WINDOW_MS = 60_000;

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  parentSessionId: string | null;
  lastAliveAt: number;
  isAlive: boolean;
}

export function registerSession(sessionId: string) {
  return insertSession({
    sessionId,
    cwd: processDeps.cwd(),
    startedAt: getState().session.sessionStartDate,
    lastAliveAt: Date.now(),
    pid: process.pid,
    parentSessionId: processDeps.env.get("LASSO_PARENT_SESSION_ID") ?? null,
  });
}

export function listSessions(): SessionSummary[] | null {
  const records = listSessionRecords();
  if (records === null) return null;

  const now = Date.now();
  return records.map((record): SessionSummary => ({
    sessionId: record.sessionId,
    cwd: record.cwd,
    parentSessionId: record.parentSessionId,
    lastAliveAt: record.lastAliveAt,
    isAlive: now - record.lastAliveAt < LIVENESS_WINDOW_MS,
  }));
}

export function advanceMailCursor(sessionId: string, mailId: number) {
  return setLastReadMailId(sessionId, mailId);
}

export function startSessionHeartbeat(sessionId: string) {
  const timer = setInterval(() => {
    if (touchSession(sessionId)) return;

    clearInterval(timer);
  }, HEARTBEAT_INTERVAL_MS);

  return () => {
    clearInterval(timer);
  };
}

export function deleteSession(sessionId: string) {
  return deleteSessionRecord(sessionId);
}

function touchSession(sessionId: string) {
  return updateSessionHeartbeat(sessionId, Date.now());
}
