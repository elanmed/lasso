import { resolveUserInput } from "./app.ts";
import { redrawPendingQuestion } from "./commands.ts";
import { advanceCursorTo, readNewMail, type Mail } from "./mail.ts";
import { print } from "./printing.ts";
import {
  deleteSession,
  registerSession,
  startSessionHeartbeat,
} from "./sessions.ts";
import { actions, getState } from "./state.ts";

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

function formatTurn(mail: Mail[]) {
  return mail
    .map(
      (item) =>
        `${item.senderSessionId} at ${new Date(item.createdAt).toISOString()}:\n${item.body}`,
    )
    .join("\n\n");
}

export function deliverMail({ mail }: { mail: Mail[] }) {
  const turn = formatTurn(mail);
  print.plain(turn);

  const lastMail = mail[mail.length - 1];
  if (lastMail !== undefined) {
    actions.terminal.setPendingInboxMailId(lastMail.id);
  }

  return turn;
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

export async function resolveUserInputOrInbox({
  isFirstInput,
}: {
  isFirstInput: boolean;
}) {
  const sessionId = getState().session.sessionId;
  actions.terminal.setPendingInboxMailId(null);
  const inputPromise = resolveUserInput({ isFirstInput });

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    const inboxWait = waitForMail(sessionId);
    const winner = await Promise.race([
      inputPromise.then((value) => ({ type: "input" as const, value })),
      inboxWait.promise.then((result) => ({ type: "inbox" as const, result })),
    ]);
    inboxWait.stop();

    if (winner.type === "input") return winner.value;
    if (winner.result === "storageFailed") return await inputPromise;

    const turn = deliverMail({ mail: winner.result });

    const rl = getState().terminal.rl;
    if (rl !== null) redrawPendingQuestion(rl);

    return turn;
  }
}
