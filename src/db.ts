import { DatabaseSync } from "node:sqlite";
import { dbDeps } from "./deps.ts";
import { getDatabasePath } from "./paths.ts";

const schema = `
CREATE TABLE IF NOT EXISTS messages (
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
  parent_session_id TEXT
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

let connection: DatabaseSync | null = null;

export function getDatabase() {
  if (connection === null) {
    connection = dbDeps.open(getDatabasePath());
    connection.exec("PRAGMA journal_mode = WAL");
    connection.exec("PRAGMA busy_timeout = 5000");
    connection.exec(schema);
  }
  return connection;
}

export function closeDatabase() {
  connection?.close();
  connection = null;
}
