import { z } from "zod";
import { getDatabase } from "./db.ts";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { print } from "./printing.ts";

const recipientsSchema = z.array(z.string());

export interface Mail {
  id: number;
  senderSessionId: string;
  body: string;
  createdAt: number;
}

type SessionMail =
  | {
      id: number;
      direction: "sent";
      recipients: string[];
      body: string;
      createdAt: number;
    }
  | {
      id: number;
      direction: "received";
      senderSessionId: string;
      body: string;
      createdAt: number;
      delivered: boolean;
    };

export function sendMail({
  senderSessionId,
  recipients,
  body,
}: {
  senderSessionId: string;
  recipients: string[];
  body: string;
}) {
  const result = tryCatch(() =>
    getDatabase()
      .prepare(
        `INSERT INTO mail (sender_session_id, recipients, body, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(senderSessionId, JSON.stringify(recipients), body, Date.now()),
  );

  if (!result.ok) {
    print.error(
      `Failed to send the mail. Error: ${getMessageFromError(result.error)}`,
    );
    return null;
  }

  return Number(result.value.lastInsertRowid);
}

export function readNewMail(sessionId: string) {
  const cursor = getMailCursor(sessionId);
  if (cursor === null) return null;

  const rowsResult = tryCatch(() =>
    getDatabase()
      .prepare(
        `SELECT id, sender_session_id, body, created_at
         FROM mail
         WHERE id > ?
           AND EXISTS (
             SELECT 1 FROM json_each(mail.recipients) WHERE value = ?
           )
         ORDER BY id`,
      )
      .all(cursor, sessionId),
  );

  if (!rowsResult.ok) {
    print.error(
      `Failed to read mail. Error: ${getMessageFromError(rowsResult.error)}`,
    );
    return null;
  }

  return rowsResult.value.map((row): Mail => ({
    id: Number(row["id"]),
    senderSessionId: String(row["sender_session_id"]),
    body: String(row["body"]),
    createdAt: Number(row["created_at"]),
  }));
}

export function readSessionMail(sessionId: string) {
  const rowsResult = tryCatch(() =>
    getDatabase()
      .prepare(
        `SELECT id, sender_session_id, recipients, body, created_at,
                id <= (
                  SELECT last_read_id FROM sessions WHERE session_id = ?
                ) AS delivered
         FROM mail
         WHERE sender_session_id = ?
           OR EXISTS (
             SELECT 1 FROM json_each(mail.recipients) WHERE value = ?
           )
         ORDER BY id`,
      )
      .all(sessionId, sessionId, sessionId),
  );

  if (!rowsResult.ok) {
    print.error(
      `Failed to read the mail. Error: ${getMessageFromError(rowsResult.error)}`,
    );
    return null;
  }

  return rowsResult.value.map((row): SessionMail => {
    const id = Number(row["id"]);
    const senderSessionId = String(row["sender_session_id"]);
    const body = String(row["body"]);
    const createdAt = Number(row["created_at"]);

    if (senderSessionId === sessionId) {
      return {
        id,
        direction: "sent",
        recipients: recipientsSchema.parse(
          JSON.parse(String(row["recipients"])),
        ),
        body,
        createdAt,
      };
    }

    return {
      id,
      direction: "received",
      senderSessionId,
      body,
      createdAt,
      delivered: row["delivered"] === 1,
    };
  });
}

export function advanceCursorTo(id: number, sessionId: string) {
  const result = tryCatch(() => {
    getDatabase()
      .prepare("UPDATE sessions SET last_read_id = ? WHERE session_id = ?")
      .run(id, sessionId);
  });

  if (!result.ok) {
    print.error(
      `Failed to advance the mail cursor. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}

function getMailCursor(sessionId: string) {
  const result = tryCatch(() =>
    getDatabase()
      .prepare("SELECT last_read_id FROM sessions WHERE session_id = ?")
      .get(sessionId),
  );

  if (!result.ok) {
    print.error(
      `Failed to read the mail cursor. Error: ${getMessageFromError(result.error)}`,
    );
    return null;
  }

  const row = result.value;
  if (row === undefined) return 0;
  return Number(row["last_read_id"]);
}

export function removeSessionRecipients(sessionId: string) {
  const databaseResult = tryCatch(() => getDatabase());
  if (!databaseResult.ok) {
    print.error(
      `Failed to remove the session from its mail. Error: ${getMessageFromError(databaseResult.error)}`,
    );
    return false;
  }

  const database = databaseResult.value;
  const rowsResult = tryCatch(() =>
    database.prepare("SELECT id, recipients FROM mail").all(),
  );
  if (!rowsResult.ok) {
    print.error(
      `Failed to remove the session from its mail. Error: ${getMessageFromError(rowsResult.error)}`,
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
          .prepare("DELETE FROM mail WHERE id = ?")
          .run(Number(row["id"]));
        return;
      }
      database
        .prepare("UPDATE mail SET recipients = ? WHERE id = ?")
        .run(JSON.stringify(remaining), Number(row["id"]));
    });

    if (!writeResult.ok) {
      print.error(
        `Failed to remove the session from its mail. Error: ${getMessageFromError(writeResult.error)}`,
      );
      return false;
    }
  }

  return true;
}

export function purgeExpiredMail() {
  const sevenDays = 1_000 * 60 * 60 * 24 * 7;
  const result = tryCatch(() => {
    getDatabase()
      .prepare("DELETE FROM mail WHERE created_at < ?")
      .run(Date.now() - sevenDays);
  });

  if (!result.ok) {
    print.error(
      `Failed to purge expired mail. Error: ${getMessageFromError(result.error)}`,
    );
    return false;
  }

  return true;
}
