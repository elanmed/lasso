import { getDatabase } from "./db.ts";
import { getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { print } from "./printing.ts";

const HEARTBEAT_INTERVAL_MS = 15_000;
const LIVENESS_WINDOW_MS = 60_000;

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  parentSessionId: string | null;
  lastAliveAt: number;
  isAlive: boolean;
}

export function registerSession(sessionId = getState().session.sessionId) {
  const result = tryCatch(() => {
    getDatabase()
      .prepare(
        `INSERT INTO sessions (session_id, cwd, started_at, last_alive_at, pid, parent_session_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sessionId,
        processDeps.cwd(),
        getState().session.sessionStartDate,
        Date.now(),
        process.pid,
        processDeps.env.get("LASSO_PARENT_SESSION_ID") ?? null,
      );
  });

  if (!result.ok) {
    print.error(
      `Failed to register the session. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}

export function listSessions(): SessionSummary[] | null {
  const rowsResult = tryCatch(() =>
    getDatabase()
      .prepare(
        `SELECT session_id, cwd, parent_session_id, last_alive_at
         FROM sessions
         ORDER BY started_at, session_id`,
      )
      .all(),
  );

  if (!rowsResult.ok) {
    print.error(
      `Failed to list sessions. Error: ${getMessageFromError(rowsResult.error)}`,
    );
    return null;
  }

  const rows = rowsResult.value;
  const now = Date.now();
  return rows.map((row): SessionSummary => ({
    sessionId: String(row["session_id"]),
    cwd: String(row["cwd"]),
    parentSessionId:
      row["parent_session_id"] === null
        ? null
        : String(row["parent_session_id"]),
    lastAliveAt: Number(row["last_alive_at"]),
    isAlive: now - Number(row["last_alive_at"]) < LIVENESS_WINDOW_MS,
  }));
}

export function startSessionHeartbeat() {
  const timer = setInterval(() => {
    if (touchSession()) return;

    clearInterval(timer);
  }, HEARTBEAT_INTERVAL_MS);

  return () => {
    clearInterval(timer);
  };
}

export function deleteSession() {
  const result = tryCatch(() => {
    getDatabase()
      .prepare("DELETE FROM sessions WHERE session_id = ?")
      .run(getState().session.sessionId);
  });

  if (!result.ok) {
    print.error(
      `Failed to delete the session. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}

export function touchSession() {
  const result = tryCatch(() => {
    getDatabase()
      .prepare("UPDATE sessions SET last_alive_at = ? WHERE session_id = ?")
      .run(Date.now(), getState().session.sessionId);
  });

  if (!result.ok) {
    print.error(
      `Failed to update the session heartbeat. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}
