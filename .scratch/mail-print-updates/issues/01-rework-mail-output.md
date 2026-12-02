# Rework the Mail output in the terminal

Type: task
Status: ready-for-agent

## Goal

A **Session** sees a **Mail** note in the terminal as one flag line that says how many **Sessions** it was sent to or received from, and one grey block per note underneath.

## Behavior

- `mailPrint(direction, sessionCount, notes)` in `src/printing.ts`, where `notes` is `{ senderSessionId, body }[]`. It owns all wording and all per-note limits; callers pass data, not strings.
- The header goes through `print.mail`, which prepends `⚑ ` and keeps the ASCII `@` swap in one place: `You got Mail from 2 sessions` for **Received**, `You sent Mail to 2 sessions` for **Sent**. No arrows, and `Mail` takes a capital M.
- `sessionCount` is the number of distinct senders for **Received** and `recipients.length` for **Sent**.
- The grey block has one entry per note, never collapsed: two notes with identical text print twice.
- **Received**: the sender session id on its own line, then the first 2 lines of the note text.
- **Sent**: the first 2 lines of the note text, with no sender line.
- Each note gets its own 2-line budget. The block grows with the batch; there is no total cap.
- The terminal output is the only thing that changes. The text `stageMail` returns and stages into the **Conversation** keeps its current form — notes joined by a blank line, each `senderSessionId at <ISO timestamp>:\n<body>` — because **Delivered** text is the payload the **Agent** reads and the terminal block is a preview of it.
- `print.mail` stays, and `mailPrint` calls it instead of building the `⚑` marker itself, the way `print.tool` owns `⚙`.

## Acceptance criteria

- `mailPrint("received", 2, [...])` with notes from two sessions writes `⚑ You got Mail from 2 sessions`, then each note's id line and 2 text lines.
- The same body delivered from two senders prints two blocks.
- `mailPrint("sent", 3, [{ senderSessionId: "self", body: "long text" }])` writes `⚑ You sent Mail to 3 sessions` and 2 lines of text, with no id line.
- A note longer than 2 lines is cut after 2 lines, and a second note below it still prints its own 2 lines.
- ASCII mode writes `@ You got Mail from 2 sessions`; no `→` or `←` appears in any Mail output.
- `stageMail` still stages `senderSessionId at <ISO timestamp>:\n<body>`, joined by a blank line, into the Conversation.
- `print.mail` has a test in its own right, with the header text it is given.
- `printing.test.ts`, `inbox.test.ts` and `tools.test.ts` cover the above; `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts` — `mailPrint` rewritten around `notes`; `print.mail` used for the header
- `src/printing.test.ts` — the arrow, ASCII-arrow and 4-line cases replaced
- `src/inbox.ts` — `stageMail` builds `notes` for the print and returns the Conversation text unchanged
- `src/tools.ts` — `send_mail` passes `recipients.length` and one note
- `src/inbox.test.ts`, `src/tools.test.ts` — call-site coverage

## Comments

Grilling, 2026-12-02. Nine decisions, settled in order:

- **Problem**: the header says nothing useful and a batch of notes reads as one note, so the grey block is where the sender has to hide. The body stays for both directions.
- **Wording**: `You got Mail from N sessions` / `You sent Mail to N sessions`. The word carries the direction, so `→` and `←` go, and `sessions` names the object where `senders`/`recipients` named the role.
- **Per-note marks**: the sender session id on its own line, no ISO timestamp — the time of a note that arrived a moment ago is noise.
- **Line budget**: each note gets its own budget rather than a shared block cap, so one long note cannot hide the ones under it. The budget is 2 lines of text.
- **Sent notes**: no id line, because every note in the block came from this Session, so the id would be repeated per note out of a small budget.
- **`print.mail`**: kept, and made the owner of the `⚑` prefix and its ASCII form; `mailPrint` builds the words only.
- **Interface**: `mailPrint(direction, sessionCount, notes)` — wording and caps behind one interface, data from the two call sites.
- **Fan-out**: one `send_mail` call inserts one row with `recipients` as a JSON array, so one note to 5 sessions is one note and one block. Repeat calls with an identical body print repeated blocks; nothing is collapsed.
- **Paper trail**: this issue only. No ADR — the decision is cheap to reverse and its trade-offs are visible in the code. No `GLOSSARY.md` change — `Mail`, `Sent`, `Received` and `Session` are used as defined.

Rejected along the way: arrows kept alongside the words (two spellings of one direction), header counts of messages as well as sessions (the body shows the notes), a total 4- or 8-line cap (the first note decides for the rest), per-note 4 lines (too much of the scrollback for a preview), deleting `print.mail` (a second flag line is how the two drift apart), and collapsing identical bodies (a comparison rule to avoid printing what was sent twice).
