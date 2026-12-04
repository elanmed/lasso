# Background-process Mail

A **Background process** that ends without being asked to now mails the **Session** that started it, and a process the parent stopped does not. The letter is self-addressed — sender and sole recipient are the owning **Session** — because `mail.sender_session_id` cannot be empty and a Background process is not a Session. The body names the `pid`, the command and the outcome, so nothing is stored beside it, and sender-equality with the reader is the marker that a letter is one of these.

Every exit the parent did not ask for sends one, a clean `0` included: a backgrounded build that finally succeeds is the wake the feature is for. A **Subagent** is covered too — it reports `Finished.` for its **Turn** and then keeps listening, so its process exit is a crash or a stop, and only the crash is news.

Settled by grilling; the reasoning and the rejected alternatives are in [ADR-0014](../../docs/adr/0014-the-harness-mails-the-owner-when-a-background-process-ends.md). `GLOSSARY.md`, `README.md` and `CHANGELOG.md` are already updated, so they describe behaviour the tickets below have not built yet.

## Tickets

- **01** Mail the owner when a process ends — `ownerSessionId`, `stopRequested`, the `onExit` callback, `reportProcessExit`. No blockers.
- **02** Forbid self-addressed Mail — the `send_mail` tool rejects the caller's own id. No blockers.
- **03** Print a process letter — no sender line, header clauses, the `/mail` heading. Blocked by 01, 02.
- **04** Tell the agent not to poll — the three prompt bullets. Blocked by 01.
