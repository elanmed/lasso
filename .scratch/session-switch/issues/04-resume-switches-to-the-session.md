# 04: `/resume` switches to the Session

**What to build:** Resuming an earlier **Session** makes the process *that* **Session** — its session id, start date, registry row, heartbeat, conversation, transcript and summaries — instead of copying its history into today's identity. The conversation is stored once, is mail-addressable under its own id again, and appears once in `/resume`. A **Session** live in another process is refused, as is the session the process is already in.

**Blocked by:** 01, 02, 03

**Status:** resolved

- [x] `/resume <startDate|index>` leaves the process in the target **Session**: same session id, same start date, its stored conversation, transcript and summaries, its own registry row and heartbeat
- [x] The next message writes the target **Session**'s rows only — no second copy of that conversation appears under another start date, and `/resume` lists it once
- [x] **Mail** addressed to the target's session id is delivered after the switch, and the id the process left is no longer addressable
- [x] Resuming a **Session** the registry reports alive in another process is refused with an error, and the current **Session** is left untouched
- [x] Resuming the start date of the **Session** the process is already in is refused with an error
- [x] The resume hint prints for the **Session** left behind when it has history
- [x] The unsent editor draft and queued messages come along; per-session usage counters restart; `/history` shows the target's transcript
- [x] **Background processes** and **Subagents** of the **Session** left behind are killed
- [x] Tests cover a switch with no duplicate rows, a refused live target, a refused self-target, and the mail arriving under the new identity

## Comments

2026-12-06 — Implemented. `resumeFromSession` becomes `switchToSession({ sessionStartDate, sessionId, isTyped })`: it refuses the session the process is already in, refuses a start date with no stored history, refuses an id the **Session registry** reports alive through the new `isSessionAlive`, and otherwise ends the current **Session** and adopts the target's id, start date, conversation, transcript and summaries, registering it and restarting the heartbeat. Because the identity is the target's, the first write after the switch rewrites that session's own rows and no copy appears under another start date. `/resume` passes the target's id from the saved-session list. Tests: adopting the identity and registry row, the history staying in one place with the left session's rows untouched, a refused live target, a refused self-target, killed background processes, the kept queue, and mail addressed to the resumed id being delivered.
