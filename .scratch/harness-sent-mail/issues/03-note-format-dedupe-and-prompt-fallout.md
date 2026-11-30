# Harness note format, dedupe, and the prompt fallout

Type: grilling
Status: resolved
Blocked by: 02

## Question

Once the harness emits the notes, what does each one say, and how does the parent tell a harness note from a model note? Resolve: the body of each event's note (ack, changed paths, finished — and whether the finish note carries the assistant's answer text), whether a change note is one per tool call or one per step for all files touched, how a burst of `create-update-delete` calls is kept from producing a flood, and which prompt lis must go so the model stops double-reporting.

## Known facts

- The prompt currently tells a non-blocking subagent to ack on launch, report after each change and report on finish, all by hand, and tells the parent to ask for exactly that. Harness notes make those lis redundant at best and contradictory at worst.
- `send_mail` notes are rendered to the parent as `senderSessionId at <ISO timestamp>:\n<body>`, so any prefix the note carries is what distinguishes it.
- A note is delivered as a user-role message at the parent's next step boundary; several notes in one batch arrive as one message.

## Comments

Grilling, 2026-11-30. The prompt rewrite that introduced `## [lasso] Mail` assumed model-sent reports; this issue exists because that assumption is now in question. Split from 02 so the mechanism is settled before the wording is rewritten again.

## Answer

A note body starts with the event word in plain text: `Started.`, `Changed src/a.ts, src/b.ts.`, `Finished: <answer>`. There is no tag that separates Harness notes from Agent notes, because the parent **Session** does not need that separation: the sender session ID already names the child, and the event word cannot describe an opinion. A tag would also suggest a guarantee that does not exist, since any **Agent** can write one.

One change note per **Turn** step, not per Tool call and not per Turn. Parallel Tool calls in one model call become one note, and a long Turn stays visible. A note lists at most 3 paths in order, then `and N more`.

The `Finished` note carries the answer exactly as the **Agent** wrote it. Mail display still cuts a note to 4 lines on the terminal, so the human view stays small while the **Conversation** receives the whole text.

Prompt fallout, once these notes exist:

- The base agent li that asks a launched **Subagent** to acknowledge, report each change and report its finish is replaced by: the Harness mails you when a subagent starts, changes files and finishes; do not ask it for reports, and mail it to steer it.
- A **Subagent** keeps its parent-ID li and gains one rule: mail your parent only to ask or to steer.
- The "announce a file before you change it, and read your inbox before touching a file another session announced" li stays: it is intent before the change, and Harness notes are fact after the change.
- The "never mail a blocking subagent" li stays.

## Comments

Grilling, 2026-11-30. An earlier proposal carried `[ack]`/`[changed]`/`[finished]` tags to separate Harness notes from Agent notes. The user challenged it, and the challenge held: event identity is what the parent needs, and a tag is not an authorship boundary. Frequency started at one note per Tool call, which a 30-edit Turn would turn into 30 notes, and one note per Turn, which reports nothing during a long Turn; per step was the middle.
