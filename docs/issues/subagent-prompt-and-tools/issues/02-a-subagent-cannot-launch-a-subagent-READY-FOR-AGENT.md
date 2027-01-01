# 02: A Subagent cannot launch a subagent

**What to build:** A session with a parent session id is offered neither `launch_subagent` nor `list_subagents`, whatever its access scope; so a read-write **Subagent** cannot delegate further and is not shown a tool that could only list an empty set. A session without a parent is offered both as before.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A read-write session with a parent is offered neither `launch_subagent` nor `list_subagents`
- [ ] A read-only session with a parent is offered neither tool
- [ ] A session without a parent is offered both, as today
- [ ] Every other tool a session is offered today is still offered in the same order
