# Repeat the last user message

`/lastmessage` reads the **Conversation**. It finds the last message with the role `user`. Two problems come from this. A **Mail** letter enters the Conversation as a `user` message, so `/lastmessage` can show a letter. **Compaction** moves old messages into summaries, so the last user message can leave the Conversation. The new **Slash command** `/repeat` needs a third thing that the Conversation does not hold: the text that the **Agent** received, not the text that the user typed.

Settled by grilling. These are the decisions the tickets below implement.

## Decisions

- **Two commands, two sources** — `/lastmessage` is a display command and reads the **Transcript**. `/repeat` is a resend command and reads a new field in the state. The Transcript holds the typed line only: a Mail letter never enters it, a **Fork** copies it, and Compaction does not touch it. The field holds the text that the Agent received, so a custom Slash command resends its expansion and `/record` resends its transcription.
- **The field** — `conversation.lastUserMessage`, type `string | null`, one setter, `null` at start.
- **The write site** — one function writes the field: `runTurn`, and only when the **Turn** has a user input. A **Mail turn** gives no user input, and the Turn step that stages a Mail letter writes nothing. This single guard is the whole Mail exclusion.
- **Lifecycle** — `/new` clears the field. A Fork sets it to `null`, because no prompt belongs to the new process. The transcript therefore keeps a fork's `/lastmessage` working with no repopulation.
- **`/repeat`** — takes no arguments and prints no echo before the Turn starts. An empty field prints `No user message to repeat` and starts no Turn. A repeat writes the field again with the same string, so a second `/repeat` sends the same text.
- **`/lastmessage`** — warns `No user message`, singular, because it shows one message.
- **The Transcript** — records the literal `/repeat`. The command adds no entry of its own.

## Rules that apply to every ticket

- One ticket per turn: implement it, get `./agent-pnpm-run.sh ci` green, then commit and push just that ticket's changes before starting the next one.
- `/repeat` re-enters through `resolveNextInput`, so its returned string becomes the next Turn's input. Nothing resolves it a second time, which is why the field must hold the expanded text and not a command name.

## Rejected alternatives

- **The Transcript for both commands** — no new state, and Mail-free by construction. Rejected because the Transcript records the typed line: `/repeat` would send the literal `/foo` instead of the expansion, and `/repeat` records `/repeat` as it runs, so a second `/repeat` would send the word `/repeat` and `/lastmessage` would show it.
- **The Conversation for both commands** — today's behaviour for `/lastmessage`: it shows a Mail letter after a Mail turn, and loses the message to Compaction.
- **An array of past prompts** — buys `/repeat 2` before anyone asked for it.
- **Prefill the editor instead of resending** — that is `/lastmessage`'s sibling problem, not a repeat.
- **Repopulate the field at Fork by scanning the copied messages** — the last copied `user` message can be a Mail letter, because a copy cannot tell the two apart.

## Tickets

- **01** The field and its write site — `state.ts`, `turn.ts`, `conversation.ts`. No blockers.
- **02** The two Slash commands — `/repeat` and the `/lastmessage` repoint, plus the README row and the CHANGELOG bullet. Blocked by 01.
