# The harness mails the owner when a background process ends

A **Background process** reported nothing. It ran, `read_process_output` answered when asked, and a **Session** that ended its **Turn** learned that the command had finished only by asking again. A **Subagent** hid that gap rather than showing it: a child writes a **Report**, and a Report covers a **Turn** — `Changed a.ts.`, `Finished.` — while the child itself stays in listen mode. So a child that crashed after its Report, or was stopped, ended and said nothing, and a plain command never had a voice at all.

Every exit that the parent did not ask for now becomes a **Mail** letter to the **Session** that started the process. `stop_process` and `stopAllProcesses` set `stopRequested` on the record, and only an exit with that flag clear sends one, so a requested stop stays silent — `stop_process` is the only way a Subagent normally ends, and the Tool's own result already says it stopped. A clean exit sends a letter like any other, because a backgrounded build that finally returns `0` is the news the feature exists for. The letter is written on `close`, where the output is complete and the exit code final.

The supervisor stays free of storage. `RunInBackgroundOptions` gains `ownerSessionId` and `onExit`, and the callers — `tools.ts` for a command, `subagents.ts` for a child — supply the callback that calls `sendMail`. The supervisor keeps one rule: a process it was told to watch, ending on its own, is worth a letter.

The letter is addressed to the Session that owns the process, from that same Session. `mail.sender_session_id` cannot be empty, and a Background process is not a Session — the glossary's own `Avoid` list says so — so a synthetic sender would have to be invented for the column. Instead the body carries the provenance: it names the `pid`, the command and the outcome. Nothing is stored alongside it. Sender-equality is the marker that a letter is one of these, and that holds only because the `send_mail` **Tool** refuses a Session as its own recipient, which is where the ban belongs: the **Agent** cannot write this letter, and the **Harness** must.

## Considered Options

- **A second table for process events** — the wake path, the cursor, the retention sweep and the unread count all key on `mail`; a second table would need a second poller and a second cursor. Rejected: it duplicates a delivery path that already works at the step boundary.
- **A synthetic sender address such as `pid:12345`** — the column stays full and the reader sees what sent it. Rejected: **Mail** is a letter one Session sends to Sessions, and a process address breaks that definition on every surface that prints a sender.
- **A **Session registry** row for the process** — then it is addressable like anything else. Rejected: `/sessions`, `list_sessions` and the unread count would show a process as a Session.
- **A `kind` column** — machine-readable provenance without parsing the body. Rejected: nothing consumed it. The one consumer that appeared is the printed header, and sender-equality answers it exactly once the Tool-level ban makes the marker exact.
- **Notifying only on a non-zero exit** — a successful background command closes silently. Rejected: the success is the wake.
- **Notifying on a requested stop as well** — one rule, no flag. Rejected: it mails on every cleanup, and cleanup is how every Subagent ends.
- **Keeping the `pid` out of the body and only in `list_processes`** — a shorter letter. Rejected: a letter that arrives hours later must name its process, or the reader has to guess which of several ended.

## Consequences

The prompt gains three bullets in place of the pair it loses: both launch paths mail automatically, polling either one is banned, and a stopped process sends nothing. That last bullet is what the letter is worth — "end your turn" is now true for a command as well as a child.

Printing tells the two sources apart in one place each. `mailPrint` and the injected user message drop the sender line when it equals the current Session, the `⚑` header counts clauses (`You got Mail from 1 session and 2 background processes`), and `/mail` heads a process letter `**→ background process**`. The `Mail turn:` label does not change: it says why a **Turn** started, and a process letter starts one as **Mail**, which is [ADR-0008](./0008-deliver-mail-at-the-step-boundary.md)'s reasoning that a letter's content does not change with its arrival.

Delivery is unchanged and free: the cursor, the step-boundary injection, the idle poller's wake and the seven-day retention all apply to these letters because they are Mail. A Subagent's crash after its `Finished.` Report is now visible to its parent, and its normal stop is not.

`GLOSSARY.md`'s **Mail** entry admits the Harness as a sender, **Sent** and **Received** lose the self-addressed letter they used to count as sent, and **Background process** gains the letter. No spec exists yet; this records the decision before the change.
