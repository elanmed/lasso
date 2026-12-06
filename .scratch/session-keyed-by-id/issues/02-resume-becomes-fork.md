# 02: `/resume` becomes `/fork`, and a fork copies

**What to build:** Continuing an earlier **Conversation** without touching it. `/fork <id>` and `/fork <index>` end the current **Session**, begin a new one with a fresh id and `startedAt`, load the source's **Conversation**, summaries and **Transcript** — from state when the source is the **Session** the process is in, from storage otherwise — and write them under the new id before returning. The source's rows are never written again, and `/resume` disappears from the command table.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `/fork <id>` starts a new **Session** with an id and `startedAt` of its own, and prints both the new id and the id it forked from
- [ ] The fork's **Conversation**, summaries and **Transcript** equal the source's, and the source's stored rows are unchanged afterwards
- [ ] Forking the **Session** the process is in copies the in-memory conversation, including messages that are not yet persisted
- [ ] Forking another **Session** copies its stored history
- [ ] The fork is persisted before the command returns, so `loadSessionHistory` and `listSavedSessions` address the new id with no message sent
- [ ] The fork's registry row records `forked_from_session_id`, and a session that was not forked records null
- [ ] A bare number is an index into the listed sessions and a non-numeric argument must equal an id exactly; a start date is rejected with an error naming the new handle
- [ ] Neither refusal survives: the process may fork its own **Session**, and may fork one that is still alive
- [ ] The end-of-session hint prints `Fork this session with /fork <id>`
- [ ] `/fork` takes `/resume`'s place in the command table and its keypress path, and `/resume` is gone rather than aliased
- [ ] Tests: fork from state, fork from storage, fork twice from one source, the source read back unchanged, the persisted-at-fork read-back, an index argument, a rejected date, and the hint string

## Comments
