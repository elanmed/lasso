import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { z } from "zod";
import { dbDeps } from "./deps.ts";
import { getDatabasePath } from "./paths.ts";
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
    getDatabase()
      .prepare("UPDATE sessions SET last_read_id = ? WHERE session_id = ?")
      .run(mailId, sessionId);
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
        `INSERT INTO sessions (session_id, cwd, started_at, last_alive_at, pid, parent_session_id, prompt, is_read_only)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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
    getDatabase()
      .prepare("DELETE FROM sessions WHERE session_id = ?")
      .run(sessionId);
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
