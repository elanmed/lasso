# Deliver Mail at the Turn's step boundary

Type: task
Status: resolved

## Goal

A **Session** reads its **Mail** during a **Turn**, at each step boundary, instead of only when it is idle at the prompt.

## Behavior

- `runTurn(userInput: string | null)`: `null` appends no user message to the **Conversation**, and `maybeCompact` at step 0 receives `""`.
- `prepareStep` delivers before every step: ask `inbox.ts` for undelivered Mail, append it to the Conversation as one user-role message, and set the cursor to the last id of the batch.
- Rendering is unchanged: items joined by a blank line, each `senderSessionId at <ISO timestamp>:\n<body>`, printed through `mailPrint("incoming", "Mail: N messages from M sessions", text)`.
- Delivery is one function in `inbox.ts`; `turn.ts` learns only "text to append".
- The poller starts a Turn and delivers nothing: `waitForMail` resolves a signal (`"mail"` or `"storageFailed"`), and the headless batch waiter returns whether Mail arrived.
- `resolveNextInput` distinguishes three outcomes: a user input, a wake Turn with no input of its own, and nothing to do.
- The wake keeps its guards: no wake while a non-blocking process is ongoing, and none while `rl.line.length > 0`.
- Headless `--wait-for-mail`: wake, `runTurn(null)`, print the answer; only answers on stdout.
- `terminal.pendingInboxMailId` and `confirmInboxDelivery` are deleted.
- The `send_mail` tool description stops saying sessions read Mail "when they are next idle".

## Acceptance criteria

- Mail that arrives during a Turn is delivered at the next step boundary, not at the end of the Turn.
- A batch of two notes from two senders delivered mid-Turn appends one user-role message and moves the cursor to the last id.
- A Turn that fails after delivery does not deliver that batch again on the next Turn.
- An idle Session with new Mail starts a Turn with no user-role message of its own, and its answer is printed as today.
- Mail that arrives after a Turn's last step boundary starts a new Turn within one second.
- No Turn starts while a non-blocking launch is ongoing or a draft is typed.
- `headless --wait-for-mail` prints one answer per batch and nothing else.
- `turn.test.ts`, `inbox.test.ts`, `app.test.ts` and `headless.test.ts` cover the above, and nothing references `confirmInboxDelivery`.

## Files

- `src/turn.ts` — `prepareStep` delivery, `userInput: string | null`
- `src/inbox.ts` — the delivery function replaces `stageMail`; the poller returns a signal
- `src/app.ts` — `resolveReadlineAnswerOrMail` and `resolveNextInput` outcomes
- `src/index.ts` — wake Turn on Mail, no `confirmInboxDelivery`
- `src/headless.ts` — the mail loop loses its own delivery
- `src/state.ts` — `pendingInboxMailId` removed
- `src/tools.ts` — `send_mail` description

## Comments

Grilling, 2026-11-30. Nine decisions, settled in this order:

- **Problem**: Mail invisible during a long Turn; that is the only thing this fixes.
- **One delivery point**: the poller stops delivering and only starts a Turn, for the interactive prompt and headless alike.
- **Rendering**: unchanged — one user-role message, the same prefix, the same `mailPrint` line.
- **Wake Turn input**: `runTurn(userInput: string | null)`, `null` appends no user message.
- **Cursor**: advances in `prepareStep` on injection, so a Turn that fails afterwards drops its batch.
- **Headless**: same shape; `stageMail` and `confirmInboxDelivery` leave `headless.ts`.
- **Home**: delivery is one function in `inbox.ts`, so `turn.ts` does not learn how Mail is rendered.
- **Guards**: both wake guards unchanged.
- **Paper trail**: ADR 0008, the **Delivered** glossary entry, and a pointer from the mail contract.

Rejected along the way: a mid-turn interrupt (unwinds a tool call at an arbitrary boundary), two-phase cursor confirm (replays Mail already in the Conversation), two delivery points (needs double-delivery arbitration), a separate `runMailTurn()` (duplicate Turn body), and a distinct mid-Turn rendering (content does not change with arrival time).

See `docs/adr/0008-deliver-mail-at-the-step-boundary.md`.

Re-run `./agent-pnpm-run.sh ci` and `./agent-pnpm-run.sh cloc`; update the README line counts if either has crossed a nearest-100 boundary.

## Answer

2026-12-01 — Verified against the tree and closed. `runTurn(userInput: string | null)` appends no user message for `null` and passes `""` to `maybeCompact` at step 0; `prepareStep` calls `inbox.stageMail` before every step, appends the batch as one user-role message and moves the cursor to the last id of the batch; the poller resolves `mail` or `storageFailed` and delivers nothing; `resolveNextInput` returns `input`, `wake` or `none`, with `wake` running `runTurn(null)`; the headless mail loop keeps only its wake and its print, and `pendingInboxMailId` and `confirmInboxDelivery` are gone. `send_mail`'s description says sessions read mail at their next turn step.
