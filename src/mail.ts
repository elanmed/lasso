import { deleteExpiredMail, insertMail, listSessionMail } from "./storage.ts";

const MAIL_RETENTION_MS = 1_000 * 60 * 60 * 24 * 7;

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
  return insertMail({
    senderSessionId,
    recipients,
    body,
    createdAt: Date.now(),
  });
}

export function readSessionMail(sessionId: string) {
  const records = listSessionMail(sessionId);
  if (records === null) return null;

  return records.map((record): SessionMail => {
    if (record.senderSessionId === sessionId) {
      return {
        id: record.id,
        direction: "sent",
        recipients: record.recipients,
        body: record.body,
        createdAt: record.createdAt,
      };
    }

    return {
      id: record.id,
      direction: "received",
      senderSessionId: record.senderSessionId,
      body: record.body,
      createdAt: record.createdAt,
      delivered: record.delivered,
    };
  });
}

export function purgeExpiredMail() {
  return deleteExpiredMail(Date.now() - MAIL_RETENTION_MS);
}
