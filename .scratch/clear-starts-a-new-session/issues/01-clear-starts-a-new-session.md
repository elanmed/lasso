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
