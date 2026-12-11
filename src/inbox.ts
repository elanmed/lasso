import { mailPrint } from "./printing.ts";
import { listNewMail, setLastReadMailId } from "./storage.ts";

const POLL_INTERVAL_MS = 1_000;

export function stageMail(sessionId: string) {
  const mail = listNewMail(sessionId);
  if (mail === null) return null;
  if (mail.length === 0) return null;

  const lastMail = mail[mail.length - 1];
  if (lastMail === undefined) return null;
  if (!setLastReadMailId(sessionId, lastMail.id)) return null;

  const mailText = mail
    .map((item) => {
      const time = new Date(item.createdAt).toISOString();
      return item.senderSessionId === sessionId
        ? `${time}:\n${item.body}`
        : `${item.senderSessionId} at ${time}:\n${item.body}`;
    })
    .join("\n\n");

  mailPrint({
    direction: "received",
    letters: mail.map((item) => ({
      senderSessionId: item.senderSessionId,
      body: item.body,
    })),
  });

  return mailText;
}

export type MailWaitOutcome = "mail" | "storageFailed" | "idleTimeout";

export function waitForMail({
  sessionId,
  idleTimeoutMs,
}: {
  sessionId: string;
  idleTimeoutMs: number | null;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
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
    if (idleTimeoutMs === null) return;
    timeout = setTimeout(() => {
      resolve("idleTimeout");
    }, idleTimeoutMs);
    timeout.unref();
  });

  return {
    promise,
    stop() {
      clearInterval(timer);
      clearTimeout(timeout);
    },
  };
}

export async function waitForMailBatch({
  sessionId,
  idleTimeoutMs,
}: {
  sessionId: string;
  idleTimeoutMs: number | null;
}) {
  const wait = waitForMail({ sessionId, idleTimeoutMs });
  const result = await wait.promise;
  wait.stop();
  if (result === "storageFailed") return null;
  return result;
}
