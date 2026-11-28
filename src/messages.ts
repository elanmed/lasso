import { z } from "zod";
import { getDatabase } from "./db.ts";
import { getState } from "./state.ts";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { print } from "./printing.ts";

const recipientsSchema = z.array(z.string());

export interface Message {
  id: number;
  senderSessionId: string;
  body: string;
  createdAt: number;
}

export function sendMessage({
  recipients,
  body,
}: {
  recipients: string[];
  body: string;
}) {
  const result = tryCatch(() =>
    getDatabase()
      .prepare(
        `INSERT INTO messages (sender_session_id, recipients, body, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        getState().session.sessionId,
        JSON.stringify(recipients),
        body,
        Date.now(),
      ),
  );

  if (!result.ok) {
    print.error(
      `Failed to send the message. Error: ${getMessageFromError(result.error)}`,
    );
    return null;
  }

  return Number(result.value.lastInsertRowid);
}

export function readNewMessages(sessionId = getState().session.sessionId) {
  const cursor = getCursorOrZero(sessionId);
  if (cursor === null) return null;

  const rowsResult = tryCatch(() =>
    getDatabase()
      .prepare(
        `SELECT id, sender_session_id, body, created_at
         FROM messages
         WHERE id > ?
           AND EXISTS (
             SELECT 1 FROM json_each(messages.recipients) WHERE value = ?
           )
         ORDER BY id`,
      )
      .all(cursor, sessionId),
  );

  if (!rowsResult.ok) {
    print.error(
      `Failed to read messages. Error: ${getMessageFromError(rowsResult.error)}`,
    );
    return null;
  }

  return rowsResult.value.map((row): Message => ({
    id: Number(row["id"]),
    senderSessionId: String(row["sender_session_id"]),
    body: String(row["body"]),
    createdAt: Number(row["created_at"]),
  }));
}

export function advanceCursorTo(
  id: number,
  sessionId = getState().session.sessionId,
) {
  const result = tryCatch(() => {
    getDatabase()
      .prepare("UPDATE sessions SET last_read_id = ? WHERE session_id = ?")
      .run(id, sessionId);
  });

  if (!result.ok) {
    print.error(
      `Failed to advance the message cursor. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}

function getCursorOrZero(sessionId: string) {
  const result = tryCatch(() =>
    getDatabase()
      .prepare("SELECT last_read_id FROM sessions WHERE session_id = ?")
      .get(sessionId),
  );

  if (!result.ok) {
    print.error(
      `Failed to read the message cursor. Error: ${getMessageFromError(result.error)}`,
    );
    return null;
  }

  const row = result.value;
  if (row === undefined) return 0;
  return Number(row["last_read_id"]);
}

export function removeSessionRecipients(
  sessionId = getState().session.sessionId,
) {
  const databaseResult = tryCatch(() => getDatabase());
  if (!databaseResult.ok) {
    print.error(
      `Failed to remove the session from its messages. Error: ${getMessageFromError(databaseResult.error)}`,
    );
    return false;
  }

  const database = databaseResult.value;
  const rowsResult = tryCatch(() =>
    database.prepare("SELECT id, recipients FROM messages").all(),
  );
  if (!rowsResult.ok) {
    print.error(
      `Failed to remove the session from its messages. Error: ${getMessageFromError(rowsResult.error)}`,
    );
    return false;
  }

  for (const row of rowsResult.value) {
    const recipients = recipientsSchema.parse(
      JSON.parse(String(row["recipients"])),
    );
    if (!recipients.includes(sessionId)) continue;

    const remaining = recipients.filter((id) => id !== sessionId);
    const writeResult = tryCatch(() => {
      if (remaining.length === 0) {
        database
          .prepare("DELETE FROM messages WHERE id = ?")
          .run(Number(row["id"]));
        return;
      }
      database
        .prepare("UPDATE messages SET recipients = ? WHERE id = ?")
        .run(JSON.stringify(remaining), Number(row["id"]));
    });

    if (!writeResult.ok) {
      print.error(
        `Failed to remove the session from its messages. Error: ${getMessageFromError(writeResult.error)}`,
      );
      return false;
    }
  }

  return true;
}

export function purgeExpiredMessages() {
  const sevenDays = 1_000 * 60 * 60 * 24 * 7;
  const result = tryCatch(() => {
    getDatabase()
      .prepare("DELETE FROM messages WHERE created_at < ?")
      .run(Date.now() - sevenDays);
  });

  if (!result.ok) {
    print.error(
      `Failed to purge expired messages. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}
