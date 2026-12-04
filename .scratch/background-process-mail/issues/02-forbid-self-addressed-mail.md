# Forbid self-addressed Mail

Type: task
Status: resolved

## Goal

Sender-equality with the reader means exactly one thing after this ticket: the **Harness** wrote a letter about a **Background process**. That holds only if an **Agent** cannot write one itself.

## Behavior

- The `send_mail` **Tool** rejects a call whose `recipients` include the calling session id, with a tool error naming the offending id and no row written. The whole call is rejected rather than the id filtered out, because a session asking to mail itself is a mistake worth reporting.
- `sendMail` and `insertMail` stay unchanged. The ban is about what an **Agent** may ask for, and `reportToParent` is unaffected either way, since a child never addresses itself.
- The self-addressed letter test in `src/mail.test.ts` becomes a rejection test, and the **Sent**/**Received** glossary entry already records the rule.

## Acceptance criteria

- `send_mail({ recipients: [<own session id>], body })` returns a tool error naming that id, and `listSessionMail` is unchanged.
- `send_mail({ recipients: [<own id>, <other id>], body })` writes nothing and reports the error.
- `send_mail({ recipients: [<other id>], body })` still writes one row per recipient.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/tools.ts` — the `send_mail` execute guard
- `src/tools.test.ts`
- `src/mail.test.ts`

## Comments

The guard sits in the `send_mail` execute, before `sendMail`, and rejects the whole call with ``Cannot send mail to your own session id <id>`` rather than filtering the id out: a session addressing itself is a mistake, and a silent filter would let a two-recipient call look like it succeeded. `sendMail`, `insertMail` and `reportToParent` are untouched — the ban is on what an Agent may ask for, and a child never addresses itself.

The self-addressed case in `mail.test.ts` moved out of `readSessionMail`: what remains there is the letter the harness writes, which is the only way a self-addressed row can now exist.
