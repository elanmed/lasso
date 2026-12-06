# 03: `/new` starts a new Session

**What to build:** Typing `/new` ends the current **Session** and starts a brand-new one — new session id, new start date, its own row in the **Session registry** and heartbeat, an empty conversation, transcript and summaries — while the **Session** left behind keeps everything and stays resumable. `/clear` is gone. Running background processes and subagents of the left **Session** are killed, the resume hint prints when there is something to return to, unsent text and queued messages come along, and the per-session usage counters restart.

**Blocked by:** 01, 02

**Status:** resolved

- [x] `/new` leaves the process in a **Session** with a session id and start date different from the one it was in, with an empty **Conversation**, **Transcript** and summaries
- [x] The new **Session** has its own **Session registry** row and its own heartbeat, and the row of the **Session** left behind is gone
- [x] The **Session** left behind keeps its history rows and appears unchanged in `/resume` and `/sessions`, and `/history` after the switch reports no chat history
- [x] Running **Background processes** and **Subagents** of the **Session** left behind are killed, and their exit letters are not addressed to the new **Session**
- [x] `Resume this session with /resume <startDate>` prints for the **Session** left behind when it has history, and prints nothing when it does not
- [x] The unsent editor draft survives, and pushed queued messages are sent into the new **Session**
- [x] Per-session usage counters restart, and the request-input token estimate is reseeded
- [x] `/clear` no longer resolves as a command anywhere in the interactive loop, and nothing prints its old output
- [x] Tests cover the switch, the killed processes, the printed output, the surviving draft and queue, and the usage counters

## Comments

2026-12-06 — Implemented. `startNewSession({ isTyped })` in `session.ts` ends the running **Session** through `endSession`, then mints a new id and start date, clears `hasEnded` and the heartbeat handle, reloads the saved sessions so the one it just left is in `/resume`, empties the conversation through the new `beginConversation` (no stored rows touched), and begins the new **Session** through `startSession` — the register-and-heartbeat pair `initInbox` now shares, leaving the single `exit` listener in `initInbox`. `/clear` and `clearCommand` are gone; the descriptor is `new` and `newCommand` reseeds the request-input estimate, zeroes the per-session usage counters, and prints `Started a new session: <sessionId>` after the resume hint for the Session it left. The editor draft and `terminal.editorInputValue` are untouched, so queued messages follow the switch. Tests: the switch and its registry/history/saved-session fallout, the killed background processes, the kept queue, and the usage reseed in `commands.test.ts`; the command lists and keymap tests moved to `/new`.
