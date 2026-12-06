# 03: `/new` starts a new Session

**What to build:** Typing `/new` ends the current **Session** and starts a brand-new one — new session id, new start date, its own row in the **Session registry** and heartbeat, an empty conversation, transcript and summaries — while the **Session** left behind keeps everything and stays resumable. `/clear` is gone. Running background processes and subagents of the left **Session** are killed, the resume hint prints when there is something to return to, unsent text and queued messages come along, and the per-session usage counters restart.

**Blocked by:** 01, 02

**Status:** ready-for-agent

- [ ] `/new` leaves the process in a **Session** with a session id and start date different from the one it was in, with an empty **Conversation**, **Transcript** and summaries
- [ ] The new **Session** has its own **Session registry** row and its own heartbeat, and the row of the **Session** left behind is gone
- [ ] The **Session** left behind keeps its history rows and appears unchanged in `/resume` and `/sessions`, and `/history` after the switch reports no chat history
- [ ] Running **Background processes** and **Subagents** of the **Session** left behind are killed, and their exit letters are not addressed to the new **Session**
- [ ] `Resume this session with /resume <startDate>` prints for the **Session** left behind when it has history, and prints nothing when it does not
- [ ] The unsent editor draft survives, and pushed queued messages are sent into the new **Session**
- [ ] Per-session usage counters restart, and the request-input token estimate is reseeded
- [ ] `/clear` no longer resolves as a command anywhere in the interactive loop, and nothing prints its old output
- [ ] Tests cover the switch, the killed processes, the printed output, the surviving draft and queue, and the usage counters
