# Print a process letter

Type: task
Status: resolved
Blocked by: 01, 02

## Goal

A process letter reads as what it is on every surface that prints **Mail**, without a `kind` column: the reader's own session id is the sender, and sender-equality is the marker.

## Behavior

- `mailPrint` and the injection in `inbox.ts` `stageMail` drop the sender line for a letter whose `senderSessionId` equals the current session id. The `⚑` block and the injected user message both lose it; the injection keeps `at <time>:` and the body.
- The `⚑` header counts clauses. Sessions are distinct senders other than the current session; background processes are letters whose sender is the current session. One clause when the other count is zero.
- `/mail` heads an entry whose sender is the current session `**→ background process** · _<date>_`, keeping ` · not yet delivered` when undelivered, and the body below it.
- `Mail turn:` does not change: it names why a **Turn** started, and a process letter starts one as **Mail**.

## Acceptance criteria

- One process letter: `⚑ You got Mail from a background process.` with no session id above the body.
- Two process letters: `⚑ You got Mail from 2 background processes.`
- One **Report** and two process letters: `⚑ You got Mail from 1 session and 2 background processes.`, with the session id above the Reported letter and neither above the process letters.
- A batch of two letters from other sessions keeps today's line: `⚑ You got Mail from 2 sessions.`
- The injected user message for a process letter is `<time>:\n<body>` with no `<session id> at ` before the timestamp.
- `/mail` shows `**→ background process** · _<date>_` for these entries and `**← received from <id>**` for the others.
- `src/printing.test.ts` and `src/inbox.test.ts` cover the four header shapes and the omitted sender line; `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts` — `mailPrint`, the header clauses, the per-letter sender line
- `src/inbox.ts` — `stageMail`'s injected text
- `src/commands.ts` — `pageMail`
- `src/printing.test.ts`, `src/inbox.test.ts`, `src/commands.test.ts`

## Comments

`mailPrint` took the sender count from its caller and no session id, which is exactly what a process letter cannot give it. It now takes a discriminated request — `{ direction: "sent", recipientCount, letters }` or `{ direction: "received", letters }` — and derives the received clauses itself: distinct senders other than the current session, and letters whose sender is the current session, joined with `and`, one clause when the other count is zero. A single process letter is `a background process`; the session clause keeps `formatCount`, so a mixed batch reads `You got Mail from 1 session and 2 background processes`. That derivation also fixed the ASCII test, which passed `2` for a single letter and so asserted a header the mail did not contain.

The sender line is dropped per letter, in `mailPrint` for the `⚑` block and in `stageMail` for the injected message, which keeps only `<time>:` above the body. `/mail` needed a fact the sent shape did not carry: `readSessionMail` now reports `delivered` on sent rows too, which is the cursor test the receipt already uses, so a process letter that the session has not staged can say ` · not yet delivered`. Every other sent letter ignores it, and the three-message pager test still prints `→ sent to …`.
