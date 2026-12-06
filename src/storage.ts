import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { z } from "zod";
import { dbDeps } from "./deps.ts";
import { getDatabasePath } from "./paths.ts";
import {
  ModelMessageSchema,
  TranscriptEntrySchema,
  interruptContent,
  type ModelMessage,
  type ModelSummary,
  type TranscriptEntry,
} from "./schemas.ts";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { print } from "./printing.ts";

const schema = `
CREATE TABLE IF NOT EXISTS mail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_session_id TEXT NOT NULL,
  recipients TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  cwd TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  last_alive_at INTEGER NOT NULL,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  pid INTEGER,
  parent_session_id TEXT,
  prompt TEXT,
  is_read_only INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS session_mail_cursors (
  session_id TEXT PRIMARY KEY,
  last_read_id INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_write_tokens INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS usage_created_at ON usage (created_at);

CREATE TABLE IF NOT EXISTS session_history (
  session_start_date INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_start_date INTEGER NOT NULL
    REFERENCES session_history (session_start_date) ON DELETE CASCADE,
  role TEXT NOT NULL,
  message TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_start_date INTEGER NOT NULL
    REFERENCES session_history (session_start_date) ON DELETE CASCADE,
  compacted TEXT NOT NULL,
  compacted_at INTEGER NOT NULL,
  tokens INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_transcript (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_start_date INTEGER NOT NULL
    REFERENCES session_history (session_start_date) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  role TEXT NOT NULL,
  message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS session_messages_session_start_date
  ON session_messages (session_start_date);

CREATE INDEX IF NOT EXISTS session_summaries_session_start_date
  ON session_summaries (session_start_date);

CREATE INDEX IF NOT EXISTS session_transcript_session_start_date
  ON session_transcript (session_start_date);
`;

const recipientsSchema = z.array(z.string());

export interface MailMessage {
  id: number;
  senderSessionId: string;
  recipients: string[];
  body: string;
  createdAt: number;
}

export interface DeliveredMailMessage extends MailMessage {
  delivered: boolean;
}

export interface SessionRecord {
  sessionId: string;
  cwd: string;
  startedAt: number;
  lastAliveAt: number;
  pid: number;
  parentSessionId: string | null;
  prompt: string | null;
  isReadOnly: boolean;
  unreadMailCount: number;
}

export interface SavedSession {
  sessionStartDate: number;
  sessionId: string;
}

export interface SessionHistory {
  messages: ModelMessage[];
  summaries: ModelSummary[];
  transcript: TranscriptEntry[];
}

export interface SessionHistoryPreview {
  role: TranscriptEntry["role"];
  message: string;
}

export interface SessionHistoryWithPreviews extends SavedSession {
  previews: SessionHistoryPreview[];
}

export interface UsageEntry {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  createdAt: number;
}

type Row = Record<string, SQLOutputValue>;

let connection: DatabaseSync | null = null;

function getDatabase() {
  if (connection === null) {
    connection = dbDeps.open(getDatabasePath());
    connection.exec("PRAGMA journal_mode = WAL");
    connection.exec("PRAGMA busy_timeout = 5000");
    connection.exec("PRAGMA foreign_keys = ON");
    connection.exec(schema);
    migrateSessionColumns(connection);
  }
  return connection;
}

function migrateSessionColumns(database: DatabaseSync) {
  const columns = new Set(
    database
      .prepare("PRAGMA table_info(sessions)")
      .all()
      .map((row) => String(row["name"])),
  );
  if (!columns.has("prompt")) {
    database.exec("ALTER TABLE sessions ADD COLUMN prompt TEXT");
  }
  if (!columns.has("is_read_only")) {
    database.exec(
      "ALTER TABLE sessions ADD COLUMN is_read_only INTEGER NOT NULL DEFAULT 0",
    );
  }
}

export function closeDatabase() {
  connection?.close();
  connection = null;
}

function runValue<T>(description: string, statement: () => T): T | null {
  const result = tryCatch(statement);
  if (!result.ok) {
    print.error(
      `Failed to ${description}. Error: ${getMessageFromError(result.error)}`,
    );
    return null;
  }
  return result.value;
}

function runAction(description: string, statement: () => void): boolean {
  const result = tryCatch(statement);
  if (!result.ok) {
    print.error(
      `Failed to ${description}. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }
  return true;
}

function runTransaction(statement: () => void) {
  const database = getDatabase();
  database.exec("BEGIN");
  try {
    statement();
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  database.exec("COMMIT");
}

function ensureSessionHistoryParent(
  database: DatabaseSync,
  sessionStartDate: number,
  sessionId: string,
) {
  database
    .prepare(
      `INSERT OR IGNORE INTO session_history (session_start_date, session_id, created_at)
       VALUES (?, ?, ?)`,
    )
    .run(sessionStartDate, sessionId, sessionStartDate);
}

function encodeRecipients(recipients: string[]) {
  return JSON.stringify(recipients);
}

function parseRecipients(encoded: unknown) {
  return recipientsSchema.parse(JSON.parse(String(encoded)));
}

function toMailMessage(row: Row): MailMessage {
  return {
    id: Number(row["id"]),
    senderSessionId: String(row["sender_session_id"]),
    recipients: parseRecipients(row["recipients"]),
    body: String(row["body"]),
    createdAt: Number(row["created_at"]),
  };
}

function toSessionRecord(row: Row): SessionRecord {
  return {
    sessionId: String(row["session_id"]),
    cwd: String(row["cwd"]),
    startedAt: Number(row["started_at"]),
    lastAliveAt: Number(row["last_alive_at"]),
    pid: Number(row["pid"]),
    parentSessionId:
      row["parent_session_id"] === null
        ? null
        : String(row["parent_session_id"]),
    prompt: row["prompt"] === null ? null : String(row["prompt"]),
    isReadOnly: row["is_read_only"] === 1,
    unreadMailCount: Number(row["unread_mail_count"]),
  };
}

function toSavedSession(row: Row): SavedSession {
  return {
    sessionStartDate: Number(row["session_start_date"]),
    sessionId: String(row["session_id"]),
  };
}

function parseMessageRow(row: Row): ModelMessage | null {
  const result = tryCatch(() =>
    ModelMessageSchema.parse(JSON.parse(String(row["message"]))),
  );
  if (!result.ok) {
    print.error("Failed to parse a stored session message");
    return null;
  }
  return result.value;
}

function parseTranscriptRow(row: Row): TranscriptEntry | null {
  const result = tryCatch(() =>
    TranscriptEntrySchema.parse({
      timestamp: Number(row["created_at"]),
      role: row["role"],
      message: row["message"],
    }),
  );
  if (!result.ok) {
    print.error("Failed to parse a stored session transcript entry");
    return null;
  }
  return result.value;
}

function toUsageEntry(row: Row): UsageEntry {
  return {
    model: String(row["model"]),
    inputTokens: Number(row["input_tokens"]),
    outputTokens: Number(row["output_tokens"]),
    cacheReadTokens: Number(row["cache_read_tokens"]),
    cacheWriteTokens: Number(row["cache_write_tokens"]),
    createdAt: Number(row["created_at"]),
  };
}

export function insertMail(message: Omit<MailMessage, "id">) {
  return runValue("send the mail", () =>
    Number(
      getDatabase()
        .prepare(
          `INSERT INTO mail (sender_session_id, recipients, body, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(
          message.senderSessionId,
          encodeRecipients(message.recipients),
          message.body,
          message.createdAt,
        ).lastInsertRowid,
    ),
  );
}

export function listNewMail(sessionId: string) {
  return runValue("read the mail", () =>
    getDatabase()
      .prepare(
        `SELECT id, sender_session_id, recipients, body, created_at
         FROM mail
         WHERE id > COALESCE(
             (SELECT last_read_id FROM sessions WHERE session_id = ?),
             0
           )
           AND EXISTS (
             SELECT 1 FROM json_each(mail.recipients) WHERE value = ?
           )
         ORDER BY id`,
      )
      .all(sessionId, sessionId)
      .map(toMailMessage),
  );
}

export function listSessionMail(sessionId: string) {
  return runValue("read the mail", () =>
    getDatabase()
      .prepare(
        `SELECT id, sender_session_id, recipients, body, created_at,
                id <= COALESCE(
                  (SELECT last_read_id FROM sessions WHERE session_id = ?),
                  0
                ) AS delivered
         FROM mail
         WHERE sender_session_id = ?
           OR EXISTS (
             SELECT 1 FROM json_each(mail.recipients) WHERE value = ?
           )
         ORDER BY id`,
      )
      .all(sessionId, sessionId, sessionId)
      .map((row): DeliveredMailMessage => ({
        ...toMailMessage(row),
        delivered: row["delivered"] === 1,
      })),
  );
}

export function setLastReadMailId(sessionId: string, mailId: number) {
  return runAction("advance the mail cursor", () => {
    runTransaction(() => {
      const database = getDatabase();
      database
        .prepare("UPDATE sessions SET last_read_id = ? WHERE session_id = ?")
        .run(mailId, sessionId);
      database
        .prepare(
          `INSERT INTO session_mail_cursors (session_id, last_read_id)
           VALUES (?, ?)
           ON CONFLICT (session_id) DO UPDATE SET last_read_id = excluded.last_read_id`,
        )
        .run(sessionId, mailId);
    });
  });
}

export function removeMailRecipient(sessionId: string) {
  return runAction("remove the session from its mail", () => {
    const database = getDatabase();
    const rows = database.prepare("SELECT id, recipients FROM mail").all();

    for (const row of rows) {
      const recipients = parseRecipients(row["recipients"]);
      if (!recipients.includes(sessionId)) continue;

      const remaining = recipients.filter((id) => id !== sessionId);
      if (remaining.length === 0) {
        database
          .prepare("DELETE FROM mail WHERE id = ?")
          .run(Number(row["id"]));
        continue;
      }

      database
        .prepare("UPDATE mail SET recipients = ? WHERE id = ?")
        .run(encodeRecipients(remaining), Number(row["id"]));
    }
  });
}

export function deleteExpiredMail(createdAtBefore: number) {
  return runAction("purge expired mail", () => {
    getDatabase()
      .prepare("DELETE FROM mail WHERE created_at < ?")
      .run(createdAtBefore);
  });
}

export function insertSession(record: Omit<SessionRecord, "unreadMailCount">) {
  return runAction("register the session", () => {
    getDatabase()
      .prepare(
        `INSERT INTO sessions (session_id, cwd, started_at, last_alive_at, pid, parent_session_id, prompt, is_read_only, last_read_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(
             (SELECT last_read_id FROM session_mail_cursors WHERE session_id = ?),
             0
           ))`,
      )
      .run(
        record.sessionId,
        record.cwd,
        record.startedAt,
        record.lastAliveAt,
        record.pid,
        record.parentSessionId,
        record.prompt,
        record.isReadOnly ? 1 : 0,
        record.sessionId,
      );
  });
}

export function listSessionRecords() {
  return runValue("list sessions", () =>
    getDatabase()
      .prepare(
        `SELECT session_id, cwd, started_at, last_alive_at, pid, parent_session_id,
                prompt, is_read_only,
                (
                  SELECT COUNT(*) FROM mail
                  WHERE id > COALESCE(
                      (
                        SELECT last_read_id FROM sessions AS own
                        WHERE own.session_id = sessions.session_id
                      ),
                      0
                    )
                    AND EXISTS (
                      SELECT 1 FROM json_each(mail.recipients)
                      WHERE value = sessions.session_id
                    )
                ) AS unread_mail_count
         FROM sessions
         ORDER BY started_at, session_id`,
      )
      .all()
      .map(toSessionRecord),
  );
}

export function updateSessionHeartbeat(sessionId: string, lastAliveAt: number) {
  return runAction("update the session heartbeat", () => {
    getDatabase()
      .prepare("UPDATE sessions SET last_alive_at = ? WHERE session_id = ?")
      .run(lastAliveAt, sessionId);
  });
}

export function deleteSessionRecord(sessionId: string) {
  return runAction("delete the session", () => {
    runTransaction(() => {
      const database = getDatabase();
      database
        .prepare(
          `INSERT INTO session_mail_cursors (session_id, last_read_id)
           SELECT session_id, last_read_id FROM sessions WHERE session_id = ?
           ON CONFLICT (session_id) DO UPDATE SET last_read_id = excluded.last_read_id`,
        )
        .run(sessionId);
      database
        .prepare("DELETE FROM sessions WHERE session_id = ?")
        .run(sessionId);
    });
  });
}

export function insertUsageEntry(entry: UsageEntry) {
  return runAction("write usage", () => {
    getDatabase()
      .prepare(
        `INSERT INTO usage (model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.model,
        entry.inputTokens,
        entry.outputTokens,
        entry.cacheReadTokens,
        entry.cacheWriteTokens,
        entry.createdAt,
      );
  });
}

export function listUsageEntries() {
  return runValue("read usage", () =>
    getDatabase()
      .prepare(
        `SELECT model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at
         FROM usage
         ORDER BY id`,
      )
      .all()
      .map(toUsageEntry),
  );
}

export function deleteExpiredUsage(createdAtBefore: number) {
  return runAction("delete expired usage", () => {
    getDatabase()
      .prepare("DELETE FROM usage WHERE created_at < ?")
      .run(createdAtBefore);
  });
}

function insertSessionMessages(
  database: DatabaseSync,
  sessionStartDate: number,
  messages: ModelMessage[],
) {
  const insertMessage = database.prepare(
    `INSERT INTO session_messages (session_start_date, role, message)
     VALUES (?, ?, ?)`,
  );
  for (const message of messages) {
    insertMessage.run(sessionStartDate, message.role, JSON.stringify(message));
  }
}

function insertSessionSummaries(
  database: DatabaseSync,
  sessionStartDate: number,
  summaries: ModelSummary[],
) {
  const insertSummary = database.prepare(
    `INSERT INTO session_summaries (session_start_date, compacted, compacted_at, tokens)
     VALUES (?, ?, ?, ?)`,
  );
  for (const summary of summaries) {
    insertSummary.run(
      sessionStartDate,
      summary.compacted,
      summary.compactedAt,
      summary.tokens,
    );
  }
}

function insertSessionTranscriptEntries(
  database: DatabaseSync,
  sessionStartDate: number,
  transcript: TranscriptEntry[],
) {
  const insertTranscriptEntry = database.prepare(
    `INSERT INTO session_transcript (session_start_date, created_at, role, message)
     VALUES (?, ?, ?, ?)`,
  );
  for (const entry of transcript) {
    insertTranscriptEntry.run(
      sessionStartDate,
      entry.timestamp,
      entry.role,
      entry.message,
    );
  }
}

export function insertSessionHistoryMessages({
  sessionStartDate,
  sessionId,
  messages,
  transcript,
}: {
  sessionStartDate: number;
  sessionId: string;
  messages: ModelMessage[];
  transcript: TranscriptEntry[];
}) {
  return runAction("save the session history", () =>
    runTransaction(() => {
      const database = getDatabase();
      ensureSessionHistoryParent(database, sessionStartDate, sessionId);
      insertSessionMessages(database, sessionStartDate, messages);
      insertSessionTranscriptEntries(database, sessionStartDate, transcript);
    }),
  );
}

function deleteAndInsertMessagesAndSummaries(
  database: DatabaseSync,
  sessionStartDate: number,
  messages: ModelMessage[],
  summaries: ModelSummary[],
) {
  database
    .prepare("DELETE FROM session_messages WHERE session_start_date = ?")
    .run(sessionStartDate);
  database
    .prepare("DELETE FROM session_summaries WHERE session_start_date = ?")
    .run(sessionStartDate);

  insertSessionMessages(database, sessionStartDate, messages);
  insertSessionSummaries(database, sessionStartDate, summaries);
}

export function replaceSessionHistory({
  sessionStartDate,
  sessionId,
  messages,
  summaries,
  transcript,
}: {
  sessionStartDate: number;
  sessionId: string;
  messages: ModelMessage[];
  summaries: ModelSummary[];
  transcript: TranscriptEntry[];
}) {
  return runAction("save the session history", () =>
    runTransaction(() => {
      const database = getDatabase();
      ensureSessionHistoryParent(database, sessionStartDate, sessionId);
      deleteAndInsertMessagesAndSummaries(
        database,
        sessionStartDate,
        messages,
        summaries,
      );
      database
        .prepare("DELETE FROM session_transcript WHERE session_start_date = ?")
        .run(sessionStartDate);
      insertSessionTranscriptEntries(database, sessionStartDate, transcript);
    }),
  );
}

export function replaceSessionMessagesAndSummaries({
  sessionStartDate,
  sessionId,
  messages,
  summaries,
}: {
  sessionStartDate: number;
  sessionId: string;
  messages: ModelMessage[];
  summaries: ModelSummary[];
}) {
  return runAction("save the compacted session history", () =>
    runTransaction(() => {
      const database = getDatabase();
      ensureSessionHistoryParent(database, sessionStartDate, sessionId);
      deleteAndInsertMessagesAndSummaries(
        database,
        sessionStartDate,
        messages,
        summaries,
      );
    }),
  );
}

export function loadSessionHistory(sessionStartDate: number) {
  return runValue("load the session history", () => {
    const database = getDatabase();
    const parent = database
      .prepare(
        "SELECT session_start_date FROM session_history WHERE session_start_date = ?",
      )
      .get(sessionStartDate);
    if (parent === undefined) return null;

    const messages: ModelMessage[] = [];
    for (const row of database
      .prepare(
        "SELECT message FROM session_messages WHERE session_start_date = ? ORDER BY id",
      )
      .all(sessionStartDate)) {
      const message = parseMessageRow(row);
      if (message !== null) messages.push(message);
    }

    const summaries = database
      .prepare(
        `SELECT compacted, compacted_at, tokens FROM session_summaries
         WHERE session_start_date = ? ORDER BY id`,
      )
      .all(sessionStartDate)
      .map((row): ModelSummary => ({
        compacted: String(row["compacted"]),
        compactedAt: Number(row["compacted_at"]),
        tokens: Number(row["tokens"]),
      }));

    const transcript: TranscriptEntry[] = [];
    for (const row of database
      .prepare(
        `SELECT created_at, role, message FROM session_transcript
         WHERE session_start_date = ? ORDER BY id`,
      )
      .all(sessionStartDate)) {
      const entry = parseTranscriptRow(row);
      if (entry !== null) transcript.push(entry);
    }

    return { messages, summaries, transcript };
  });
}

export function hasSessionHistory(sessionStartDate: number) {
  return runValue("check the session history", () => {
    const row = getDatabase()
      .prepare("SELECT 1 FROM session_history WHERE session_start_date = ?")
      .get(sessionStartDate);
    return row !== undefined;
  });
}

export function listSavedSessions() {
  return runValue("list the saved sessions", () =>
    getDatabase()
      .prepare(
        `SELECT session_start_date, session_id FROM session_history
         ORDER BY session_start_date DESC`,
      )
      .all()
      .map(toSavedSession),
  );
}

export function listSessionHistoriesWithPreviews() {
  return runValue("list the saved session previews", () => {
    const rows = getDatabase()
      .prepare(
        `WITH ranked AS (
           SELECT session_start_date,
                  created_at,
                  role,
                  message,
                  row_number() OVER (
                    PARTITION BY session_start_date ORDER BY id
                  ) AS rank
           FROM session_transcript
           WHERE message != ?
         )
         SELECT session_history.session_start_date AS session_start_date,
                session_history.session_id AS session_id,
                ranked.created_at AS created_at,
                ranked.role AS role,
                ranked.message AS message
         FROM session_history
         LEFT JOIN ranked
           ON ranked.session_start_date = session_history.session_start_date
          AND ranked.rank <= 5
         ORDER BY session_history.session_start_date DESC, ranked.rank`,
      )
      .all(interruptContent);

    const sessions = new Map<number, SessionHistoryWithPreviews>();
    for (const row of rows) {
      const { sessionStartDate, sessionId } = toSavedSession(row);
      let session = sessions.get(sessionStartDate);
      if (session === undefined) {
        session = { sessionStartDate, sessionId, previews: [] };
        sessions.set(sessionStartDate, session);
      }
      if (row["message"] === null) continue;

      const entry = parseTranscriptRow(row);
      if (entry !== null) {
        session.previews.push({ role: entry.role, message: entry.message });
      }
    }
    return [...sessions.values()];
  });
}

export function deleteSessionHistory(sessionStartDate: number) {
  return runAction("delete the session history", () => {
    getDatabase()
      .prepare("DELETE FROM session_history WHERE session_start_date = ?")
      .run(sessionStartDate);
  });
}

export function deleteExpiredSessionHistory(createdAtBefore: number) {
  return runValue("delete expired session history", () =>
    Number(
      getDatabase()
        .prepare("DELETE FROM session_history WHERE created_at < ?")
        .run(createdAtBefore).changes,
    ),
  );
}
