# 04: `/resume` switches to the Session

**What to build:** Resuming an earlier **Session** makes the process *that* **Session** — its session id, start date, registry row, heartbeat, conversation, transcript and summaries — instead of copying its history into today's identity. The conversation is stored once, is mail-addressable under its own id again, and appears once in `/resume`. A **Session** live in another process is refused, as is the session the process is already in.

**Blocked by:** 01, 02, 03

**Status:** ready-for-agent

- [ ] `/resume <startDate|index>` leaves the process in the target **Session**: same session id, same start date, its stored conversation, transcript and summaries, its own registry row and heartbeat
- [ ] The next message writes the target **Session**'s rows only — no second copy of that conversation appears under another start date, and `/resume` lists it once
- [ ] **Mail** addressed to the target's session id is delivered after the switch, and the id the process left is no longer addressable
- [ ] Resuming a **Session** the registry reports alive in another process is refused with an error, and the current **Session** is left untouched
- [ ] Resuming the start date of the **Session** the process is already in is refused with an error
- [ ] The resume hint prints for the **Session** left behind when it has history
- [ ] The unsent editor draft and queued messages come along; per-session usage counters restart; `/history` shows the target's transcript
- [ ] **Background processes** and **Subagents** of the **Session** left behind are killed
- [ ] Tests cover a switch with no duplicate rows, a refused live target, a refused self-target, and the mail arriving under the new identity
