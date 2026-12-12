import { getState } from "./state.ts";
import { getParentSessionId } from "./sessions.ts";
import { SUBAGENT_IDLE_EXIT_CODE, type EndedProcess } from "./supervisor.ts";
import { deleteExpiredMail, insertMail, listSessionMail } from "./storage.ts";
import { bold, getMessageFromError } from "./utils.ts";

const MAIL_RETENTION_MS = 1_000 * 60 * 60 * 24 * 7;

type SessionMail =
  | {
      id: number;
      direction: "sent";
      recipients: string[];
      body: string;
      createdAt: number;
      delivered: boolean;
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

export function reportToParent(body: string) {
  const parentSessionId = getParentSessionId();
  if (parentSessionId === null) return false;

  return (
    sendMail({
      senderSessionId: getState().session.sessionId,
      recipients: [parentSessionId],
      body,
    }) !== null
  );
}

export function reportProcessExit({
  ownerSessionId,
  body,
}: {
  ownerSessionId: string;
  body: string;
}) {
  return (
    sendMail({
      senderSessionId: ownerSessionId,
      recipients: [ownerSessionId],
      body,
    }) !== null
  );
}

function describeExit({
  exitCode,
  signal,
}: {
  exitCode: number | null;
  signal: string | null;
}) {
  return signal === null
    ? `exited with code ${String(exitCode)}`
    : `was killed by signal ${signal}`;
}

export function formatProcessExitBody(ended: EndedProcess) {
  return `${bold(`Process ${String(ended.pid)}`)} "${ended.command}" ${describeExit(ended)}.`;
}

export function formatSubagentExitBody(sessionId: string, ended: EndedProcess) {
  const head = `Subagent ${sessionId} (pid ${String(ended.pid)})`;
  if (ended.exitCode === SUBAGENT_IDLE_EXIT_CODE) {
    return `${head} closed after 10 idle minutes with no mail.`;
  }
  return `${head} ${describeExit(ended)}.`;
}

export function reportChangedFiles(filePaths: string[]) {
  if (filePaths.length === 0) return false;

  return reportToParent(`Changed ${filePaths.join(", ")}.`);
}

export function reportFinished(text: string) {
  return reportToParent(text === "" ? "Finished." : `Finished: ${text}`);
}

export function reportFailed(error: unknown) {
  return reportToParent(
    `Failed: ${getMessageFromError(error, { forceSingleLine: true })}`,
  );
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
        delivered: record.delivered,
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
