# 01: End a Session mid-process

**What to build:** One call that ends the running **Session**, usable without exiting the process, and an exit path that is just that call followed by the process exiting. Nothing the user sees changes yet: quitting still deregisters the session, kills its background processes and subagents, and prints `Resume this session with /resume <startDate>`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] One call ends a **Session**: deregisters its **Session registry** row, stops its heartbeat, kills its **Background processes** and **Subagents**, and prints the resume hint naming its start date when that session has history
- [ ] Printing the resume hint is skipped for a **Session** that never wrote history
- [ ] Exiting the process performs that call and then exits, and still ends the process exactly once when two exit paths race
- [ ] Registry deregistration, heartbeat stop and process killing are no longer three separate process-exit listeners
- [ ] Tests cover the end call on a **Session** with background processes and with and without history, and the exit path still ends the session
