# Add `/repeat` and move `/lastmessage` onto the Transcript

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

`/repeat` sends the last user message again as a new Turn. `/lastmessage` shows the last message the user typed, so a Mail letter and Compaction cannot change what it shows.

## Behavior

- `src/commands.ts`: `slashCommandDescriptors` gains `repeat` after `lastmessage`. `onTyped` returns `getState().conversation.lastUserMessage` when it is a string. When it is `null` it prints `No user message to repeat` through `streamingSupportedWithSpacing(true, …)` and returns `null`, so no Turn starts. The descriptor has no `takesArgs`, so `/repeat 2` prints `Usage: /repeat` from the existing guard, and no `onKeypress`, so no keymap binds it by default.
- No echo: `onTyped` prints nothing when the field holds a string. The returned string becomes the next Turn's input through `resolveNextInput`, and the output fence shows the answer.
- The Transcript keeps the literal `/repeat` that `resolveReadlineQuestion` writes before the command resolves. The command adds no transcript entry.
- `pageLastMessage` reads `getState().conversation.transcript.findLast((entry) => entry.role === "user")` and uses `entry.message`. It keeps its `SpacingOpts` signature and its `isTyped` handling. A missing entry, or an empty message, warns `No user message`.
- `README.md`: one row in the builtin Slash command table, `/repeat` with `Send the last user message again as a new turn`.
- `CHANGELOG.md`: one bullet under `Unreleased`.

## Acceptance criteria

- After a Turn whose input was `"hello"`, `/repeat` starts a Turn whose last message in the Conversation is a `user` message with the text `"hello"`.
- `/repeat` twice sends `"hello"` twice.
- After a custom Slash command expanded to file content, `/repeat` sends that content, not the command name.
- On a fresh Session, `/repeat` prints `No user message to repeat` and starts no Turn.
- `/repeat 2` prints `Usage: /repeat` and starts no Turn.
- `/lastmessage` after a Mail turn shows the last typed message, not the letter.
- `/lastmessage` after a Compaction that removed the message from the Conversation still shows it.
- `/lastmessage` with no `user` entry in the Transcript prints `No user message`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`, `src/commands.test.ts`
- `README.md`, `CHANGELOG.md`
