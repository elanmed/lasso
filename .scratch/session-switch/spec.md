# Session switch: `/new` and a literal `/resume`

## Problem Statement

Clearing the conversation wipes it. `/clear` deletes the running **Session**'s **Conversation**, **Transcript** and summaries, so the session the user was in drops out of `/resume` and a wrong keystroke costs a conversation with no way back. What the user wants from `/clear` is a fresh start, not a deletion.

`/resume` has the opposite problem. It claims to bring back an earlier conversation, but it keeps the arriving process's session id and start date and copies the stored history into them, so the resumed conversation is rewritten under today's identity: the original rows stay, a second copy appears on the next message, the session the user was talking to stops being addressable by **Mail**, and two entries in `/resume` describe the same conversation, one a prefix of the other.

Both problems come from one misdefinition: a **Session** has been treated as a run of the process rather than as the identity that owns a conversation.

## Solution

`/clear` becomes `/new`, and `/resume` becomes literal: one mechanism, a **Session switch**. A process hosts one **Session** at a time and switches to another — to a brand-new one on `/new`, to an existing one on `/resume` — carrying nothing over but the process itself.

`/new` starts a new **Session** and leaves the old one intact and resumable, so a mistaken `/new` is undone by resuming what it left. `/resume` adopts the target **Session**'s own identity, so its conversation stays one conversation, addressed by one id, in one set of rows. Switching kills the background processes and subagents of the **Session** being left, refuses a target that is live in another process, changes identity only — configuration, **Context** and MCP connections stay the process's — keeps the editor draft and the message queue, zeroes the per-session usage counters, and preserves how much of its mail each **Session** has already seen.

## User Stories

1. As a user with an unhelpful conversation, I want a fresh session without losing the old one, so that starting over is free.
2. As a user who typed `/new` by mistake, I want the session I left to still be resumable, so that a slip costs nothing.
3. As a user who has just switched away, I want to be told how to get back, so that undo is discoverable.
4. As a user resuming an earlier conversation, I want it to be *that* session, so that mail addressed to it and its place in `/resume` still mean something.
5. As a user resuming, I want the conversation to appear exactly once in `/resume`, so that I don't have to guess which entry is real.
6. As a user resuming, I want to keep talking to whoever was mailing that session, so that the address survives the switch.
7. As a user, I want `/resume` to refuse a session another process is using, so that two processes never write over one conversation.
8. As a user, I want `/resume` on a dead session's id to work even after that process exited, so that quitting doesn't break addressing.
9. As a user with a background process running, I want to know it dies when I switch sessions, so that I don't believe work is continuing when it isn't.
10. As a user with subagents running, I want the same guarantee, so that their reports don't arrive at an address nobody reads.
11. As a user mid-draft, I want my unsent text to survive a switch, so that I don't retype what I had started.
12. As a user with queued messages, I want them to be sent into the session I switched to, so that nothing I typed is silently dropped.
13. As a user, I want the token and cost counters to describe the session I'm in, so that a new session doesn't inherit spend it never made.
14. As a user with a usage limit, I want the window to still count every session's tokens, so that switching doesn't hide spend.
15. As a user, I want `/history` to show the session I'm in, so that it matches the conversation on screen.
16. As a user, I want a session I return to after switching to still show only the mail I haven't seen, so that I don't re-handle a week of letters.
17. As a user, I want `/reload` alone to re-read configuration and **Context**, so that switching cannot half-fail on a down MCP server.
18. As a user, I want `/clear` to be gone rather than quietly aliased, so that the old word doesn't mean the opposite of what it used to.
19. As a user reading `/sessions`, I want a switched-to session to be marked as this session, so that the list matches where I am.
20. As a headless user, I want nothing to change, so that a task's single answer still comes back on stdout.

## Implementation Decisions

**Session switch.** One function — in the session module — takes a target and performs the whole switch: end the current **Session**'s life, then begin the target's. Two targets: a brand-new identity, and an existing start date. `/new` passes the first, `/resume` the second, so the two commands are one path with different arguments.

**Ending a session is now callable mid-process.** Today deregistration lives in a process-exit listener, process killing in another, and the resume hint inside the function that exits the process. These become one `endSession`-style call — deregister the **Session registry** row, stop the heartbeat, kill the **Session**'s **Background processes** and **Subagents**, print the resume hint when the **Session** has history — and the exit path becomes "end the **Session**, then exit the process".

**State swap.** The switch replaces the session fields (id, start date, saved sessions) and the conversation fields (messages, summaries, transcript, the has-written-history flag) together, in memory, and reseeds the request-input token estimate the way `/clear` does today. Configuration, **Context**, **Context** entries, skills, custom slash commands and the terminal's read-only flag are the process's and are untouched.

**Identity comes from the target, not from the environment.** The session id is read from the environment at start only, for subagent children; after a switch nothing re-reads it, and children launched later take the current state. A switch restarts the heartbeat interval, because the running interval holds the id it started with.

**Refusing a live target.** `/resume` consults **Session registry** liveness — a heartbeat within the existing liveness window — and refuses a target that is alive in another process, and refuses an argument that names the session the process is already in.

**The mail cursor belongs to the Session.** The cursor stays on the registry row for live queries; the durable session row keeps a copy, written when the **Session** ends and read back when one begins. A returning **Session** therefore continues reading where it stopped, and a registry row that has just been created no longer implies "nothing has been read".

**Usage.** The per-session counters are memory-only, so the switch zeroes them; the SQLite usage table keeps no session id and the rolling window that **Usage limits** read is untouched.

**Nothing is deleted.** No switch deletes history rows; the **Session** left behind is an ordinary past **Session** addressed by its start date, unchanged in `/resume` and `/sessions`.

**Naming.** `/new` replaces `/clear` in the command table, in the keypress hint path and in the descriptor the interactive loop resolves; `/clear` is removed, not aliased. Headless mode reaches neither command, as before.

## Testing Decisions

A good test states observable behaviour — what the user or the database can see after a command — and never reaches into the switch's internals. It asserts on the whole resulting state or the whole printed output rather than on individual fields, and on rows read back through the storage seam rather than on SQL.

Seam: the **Slash command** handlers, driven with the existing test context that supplies one in-memory SQLite database, a fake filesystem and a fake environment. Both `/new` and `/resume` are called as commands and then observed through state, printed output and storage reads — the same seam the existing clear-command and resume tests use. The interactive loop is not exercised; nor is process exit, beyond the extracted end-of-session call.

Module coverage: the session module (switch to a new identity, switch to an existing one, refusal cases), the commands module (output of `/new`, output of `/resume`, the descriptor table no longer containing a clear command), the inbox/registry module (cursor saved on end, restored on begin, heartbeat restarted under the new id), the supervisor (a switch kills the leaving **Session**'s processes), and the conversation module (the has-written-history flag after a switch, so no duplicates appear).

Prior art: the existing tests for the clear command, for resuming a session, for registering and deregistering a **Session**, and for the supervisor's stop-all path.

## Out of Scope

- Taking over a **Session** another process is using; the answer is a refusal, not a handover.
- An undo command, a `/back`, or a stack of sessions: resuming the start date is the undo.
- Re-reading configuration, **Context** or MCP servers on switch — that stays `/reload`'s job.
- Per-session usage in SQLite, or any report of what a previous **Session** spent.
- **Mail** re-addressed, replayed or merged across a switch; letters to the id a process left simply expire.
- `/new` or `/resume` in headless mode.
- Changes to the `/sessions` pager beyond the session it marks as current.
- Passing a **Session**'s working directory along: **Context** is the process's.

## Further Notes

Recorded as [ADR-0016](../../docs/adr/0016-a-session-is-an-identity-a-process-hosts.md), which amends one sentence of [ADR-0015](../../docs/adr/0015-session-history-lives-in-the-database.md). `GLOSSARY.md` defines **Session** as the identity a process hosts, **Resume** as a switch, and ends **Background processes** and **Subagents** with their **Session** whether it exits or switches away. The originating issue is [issue.md](./issue.md).

`/clear` disappearing is a breaking change for a documented command, so it belongs in the CHANGELOG and in the README's command table. The pre-1.0 rule the repo already follows applies: no compatibility shim.
