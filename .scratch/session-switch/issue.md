# `/clear` starts a new session

Status: needs-triage

## Problem

`/clear` wipes this session's **Conversation**, **Transcript** and **Summaries**, so the session you were in disappears from `/resume`.

## Idea

Treat `/clear` as "stop this session, start a fresh one", the way quitting and relaunching does: a new `sessionStartDate`, a new session id, a new **Session registry** row, fresh history. The old session keeps its transcript and stays resumable, so a mistaken `/clear` is undoable.

## Consequences to settle before specing

- The session id is the **Mail** address: letters already addressed to it, and any the **Harness** sends for that session's **Background processes**, go to an id nobody reads.
- Background processes and **Subagents** carry `ownerSessionId` and `parentSessionId`: their exit letters and `list_subagents` rows point at the old id, and they drop out of the new session's list while still running.
- Heartbeats are keyed by session id, so rotation means deregistering and registering mid-run.
- `/history`, the printed `Resume this session with /resume <startDate>` line and any state keyed on the start date have to move with it.

## Comments

2026-12-06 — Grilled to a shared understanding. The outcome is bigger than the idea above: a **Session** becomes the identity a process hosts, so `/clear` is replaced by `/new` and `/resume` becomes literal. Decisions:

- `/clear` is deleted, no alias; `/new` ends the current **Session** and starts a new one (new id, start date, registry row, empty history).
- Nothing is deleted: the **Session** left behind keeps its history and stays resumable, and that is the undo. The switch prints the `Resume this session with /resume <startDate>` line for it when it has history.
- `/resume` switches the process to that **Session**'s identity rather than copying its history in, removing today's duplicate-row behaviour where a resume writes a second copy under the arriving process's start date.
- Switching kills the leaving **Session**'s **Background processes** and **Subagents**; it refuses a target the registry reports alive; it is identity only, so configuration, **Context** and MCP connections stay the process's and `/reload` keeps its job.
- The editor draft and the **Message queue** carry into the new **Session**; per-session usage counters zero; the mail cursor moves off the registry row onto the durable session row so a switch does not replay the inbox.

Recorded in [ADR-0016](../../../docs/adr/0016-a-session-is-an-identity-a-process-hosts.md), which amends one sentence of [ADR-0015](../../../docs/adr/0015-session-history-lives-in-the-database.md). `GLOSSARY.md`'s **Session**, **Resume**, **Background process** and **Subagent** entries are updated to match. The implementation consequences to spec: a `switchSession()` extracted from the exit path (deregistration, heartbeat restart, `stopAllProcesses`, hint), the cursor column moved to the session row, and the registry row left as liveness only.
