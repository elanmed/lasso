import { getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import {
  insertSession,
  listSessionRecords,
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

export function getParentSessionId() {
  return processDeps.env.get("LASSO_PARENT_SESSION_ID") ?? null;
}

export function registerSession(sessionId: string) {
  return insertSession({
    sessionId,
    cwd: processDeps.cwd(),
    startedAt: getState().session.sessionStartDate,
    lastAliveAt: Date.now(),
    pid: process.pid,
    parentSessionId: getParentSessionId(),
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

export function startSessionHeartbeat(sessionId: string) {
  const timer = setInterval(() => {
    if (updateSessionHeartbeat(sessionId, Date.now())) return;

    clearInterval(timer);
  }, HEARTBEAT_INTERVAL_MS);

  return () => {
    clearInterval(timer);
  };
}
