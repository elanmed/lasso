import { mailPrint } from "./printing.ts";
import { registerSession, startSessionHeartbeat } from "./sessions.ts";
import {
  deleteSessionRecord,
  listNewMail,
  setLastReadMailId,
} from "./storage.ts";
import { formatCount } from "./utils.ts";
import { reportToParent } from "./mail.ts";
import { getState } from "./state.ts";

const POLL_INTERVAL_MS = 1_000;

export function initInbox() {
  const { sessionId } = getState().session;
  registerSession(sessionId);
  reportToParent("Started.");
  const stopHeartbeat = startSessionHeartbeat(sessionId);

  process.once("exit", () => {
    stopHeartbeat();
    deleteSessionRecord(sessionId);
  });
}

export function stageMail(sessionId: string) {
  const mail = listNewMail(sessionId);
  if (mail === null) return null;
  if (mail.length === 0) return null;

  const lastMail = mail[mail.length - 1];
  if (lastMail === undefined) return null;
  if (!setLastReadMailId(sessionId, lastMail.id)) return null;

  const mailText = mail
    .map(
      (item) =>
        `${item.senderSessionId} at ${new Date(item.createdAt).toISOString()}:\n${item.body}`,
    )
    .join("\n\n");

  const senderCount = new Set(mail.map((item) => item.senderSessionId)).size;
  mailPrint(
    "incoming",
    `Mail: ${formatCount("message", "messages", mail.length)} from ${formatCount("session", "sessions", senderCount)}`,
    mailText,
  );

  return mailText;
}

export type MailWaitOutcome = "mail" | "storageFailed";

export function waitForMail(sessionId: string) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const promise = new Promise<MailWaitOutcome>((resolve) => {
    timer = setInterval(() => {
      const mail = listNewMail(sessionId);
      if (mail === null) {
        resolve("storageFailed");
        return;
      }
      if (mail.length === 0) return;
      resolve("mail");
    }, POLL_INTERVAL_MS);
  });

  return {
    promise,
    stop() {
      clearInterval(timer);
    },
  };
}

export async function waitForMailBatch(sessionId: string) {
  const wait = waitForMail(sessionId);
  const result = await wait.promise;
  wait.stop();
  if (result === "storageFailed") return null;
  return true;
}
