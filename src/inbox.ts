import { resolveUserInput } from "./app.ts";
import { cancelPendingQuestionForMail } from "./commands.ts";
import { advanceCursorTo, readNewMail, type Mail } from "./mail.ts";
import { clearPromptLine, mailPrint } from "./printing.ts";
import {
  deleteSession,
  registerSession,
  startSessionHeartbeat,
} from "./sessions.ts";
import { formatCount } from "./utils.ts";
import { actions, getState, isQuestionPending } from "./state.ts";

const POLL_INTERVAL_MS = 1_000;

export function initInbox() {
  const { sessionId } = getState().session;
  registerSession(sessionId);
  const stopHeartbeat = startSessionHeartbeat(sessionId);

  process.once("exit", () => {
    stopHeartbeat();
    deleteSession(sessionId);
  });
}

export function stageMail(mail: Mail[]) {
  const mailTurn = mail
    .map(
      (item) =>
        `${item.senderSessionId} at ${new Date(item.createdAt).toISOString()}:\n${item.body}`,
    )
    .join("\n\n");

  const senderCount = new Set(mail.map((item) => item.senderSessionId)).size;
  if (isQuestionPending()) clearPromptLine();
  mailPrint(
    "incoming",
    `Mail: ${formatCount("message", "messages", mail.length)} from ${formatCount("session", "sessions", senderCount)}`,
    mailTurn,
  );

  const lastMail = mail[mail.length - 1];
  if (lastMail !== undefined) {
    actions.terminal.setPendingInboxMailId(lastMail.id);
  }

  return mailTurn;
}

export function confirmInboxDelivery(sessionId: string) {
  const mailId = getState().terminal.pendingInboxMailId;
  if (mailId === null) return true;
  if (!advanceCursorTo(mailId, sessionId)) return false;

  actions.terminal.setPendingInboxMailId(null);
  return true;
}

function waitForMail(sessionId: string) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const promise = new Promise<Mail[] | "storageFailed">((resolve) => {
    timer = setInterval(() => {
      const mail = readNewMail(sessionId);
      if (mail === null) {
        resolve("storageFailed");
        return;
      }
      if (mail.length === 0) return;
      resolve(mail);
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
  return result;
}

export async function resolveUserInputOrInbox({
  isFirstInput,
}: {
  isFirstInput: boolean;
}) {
  const sessionId = getState().session.sessionId;
  actions.terminal.setPendingInboxMailId(null);
  const inputWinner = resolveUserInput({ isFirstInput }).then((value) => ({
    type: "input" as const,
    value,
  }));

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    const inboxWait = waitForMail(sessionId);
    const inboxWinner = inboxWait.promise.then((value) => ({
      type: "inbox" as const,
      value,
    }));
    const winner = await Promise.race([inputWinner, inboxWinner]);
    inboxWait.stop();

    if (winner.type === "input") return winner.value;
    if (winner.value === "storageFailed") return (await inputWinner).value;

    const { rl, isNonBlockingProcessOngoing } = getState().terminal;
    if (isNonBlockingProcessOngoing) continue;
    if (rl !== null && rl.line.length > 0) continue;

    const mailTurn = stageMail(winner.value);
    cancelPendingQuestionForMail();

    return mailTurn;
  }
}
