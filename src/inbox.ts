import { resolveUserInput } from "./app.ts";
import { redrawPendingQuestion } from "./commands.ts";
import { advanceCursorTo, readNewMessages, type Message } from "./messages.ts";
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

function formatTurn(messages: Message[]) {
  return messages
    .map(
      (message) =>
        `${message.senderSessionId} at ${new Date(message.createdAt).toISOString()}:\n${message.body}`,
    )
    .join("\n\n");
}

export function deliverMessages({ messages }: { messages: Message[] }) {
  const turn = formatTurn(messages);
  print.plain(turn);

  const lastMessage = messages[messages.length - 1];
  if (lastMessage !== undefined) {
    actions.terminal.setPendingInboxMessageId(lastMessage.id);
  }

  return turn;
}

export function confirmInboxDelivery(sessionId: string) {
  const messageId = getState().terminal.pendingInboxMessageId;
  if (messageId === null) return true;
  if (!advanceCursorTo(messageId, sessionId)) return false;

  actions.terminal.setPendingInboxMessageId(null);
  return true;
}

function waitForMessages(sessionId: string) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const promise = new Promise<Message[] | "storageFailed">((resolve) => {
    timer = setInterval(() => {
      const messages = readNewMessages(sessionId);
      if (messages === null) {
        resolve("storageFailed");
        return;
      }
      if (messages.length === 0) return;
      resolve(messages);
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
  actions.terminal.setPendingInboxMessageId(null);
  const inputPromise = resolveUserInput({ isFirstInput });

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    const inboxWait = waitForMessages(sessionId);
    const winner = await Promise.race([
      inputPromise.then((value) => ({ type: "input" as const, value })),
      inboxWait.promise.then((result) => ({ type: "inbox" as const, result })),
    ]);
    inboxWait.stop();

    if (winner.type === "input") return winner.value;
    if (winner.result === "storageFailed") return await inputPromise;

    const turn = deliverMessages({ messages: winner.result });

    const rl = getState().terminal.rl;
    if (rl !== null) redrawPendingQuestion(rl);

    return turn;
  }
}
