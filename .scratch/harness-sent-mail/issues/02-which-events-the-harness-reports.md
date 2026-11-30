# Which events the harness turns into mail

Type: grilling
Status: resolved

## Question

Reporting is currently a prompt instruction: the model has to remember to mail an ack, a note per change, and a note when it finishes, and a model that forgets is a parent that cannot tell running from stuck. The harness knows all three events for free.

Which events should the harness report automatically, to whom, and with what content? Candidates: a subagent's start (ack), the end of each **Turn**, and each `bash` call whose `fileSystemAccessType` is `create-update-delete` (the call already carries `filePaths`). Resolve also: recipients (the parent only, or every session?), whether blocking runs are excluded, whether the model keeps any reporting duty afterwards, and what a session with no parent does.

## Known facts

- `turn.ts` passes `onToolExecutionStart` and `onToolExecutionEnd` to `generateText`; both receive `{ toolCallId, toolName, input: unknown }`, and the `bash` input carries `fileSystemAccessType: "read" | "create-update-delete"` plus `filePaths`.
- Turn success returns `generateTextResult.value.text`; `onStepEnd` already appends each step's response messages.
- A blocking subagent's stdin is the raw task plus a "do not send mail" note, and its parent is blocked in the tool call, reading only the stdout result. A non-blocking subagent receives the subagent prompt, runs `--wait-for-mail`, and prints nothing to stdout once `--silent` lands.
- `sendMail({ senderSessionId, recipients, body })` inserts one row; delivery to the recipient happens at a step boundary (ADR 0008).

## Comments

Grilling, 2026-11-30. Direction from the user: "the harness should send mail to the parent when it starts, and at the end of each turn? it should also send mail on bash tool calls when the type is create update delete?" — the three events named are the starting point, not settled. Split from the prompt work so the mechanism can be decided before the prompt lis shrink.

## Answer

The Harness writes Mail for three events: the start of a **Subagent**, the end of each **Turn**, and each `bash` **Tool** call with `fileSystemAccessType: create-update-delete`.

Recipients are the parent **Session** only. A **Session** without a parent writes no Mail, so the top-level session needs no special case. A **Blocking subagent** writes no Mail: its parent Session waits for the Tool result, so a note would arrive after the result and add nothing, and the existing "blocking subagents must not send mail" rule stays true for the Harness and the Agent alike.

A **Session** needs two facts to decide what to report: the parent session ID, and whether it is blocking. The parent ID is already in `LASSO_PARENT_SESSION_ID`. The blocking marker is open — see ticket 04.

## Comments

Grilling, 2026-11-30. The three events answer the three questions a parent asks: is it alive (start), what is it touching (change), is it done and what did it produce (finish). A heartbeat was rejected because the **Session registry** already shows liveness. Blocking runs were excluded because their parent is parked inside the Tool call. One-way reporting was accepted for now; the parent cannot address the child until ticket 01 lands.
