# Add the last user message field

Type: task
Status: ready-for-agent

## Goal

The state holds the last user message, and the only function that writes it is the Turn function. A Mail turn and a staged Mail letter leave it alone.

## Behavior

- `src/state.ts`: `ConversationState` gains `lastUserMessage: string | null`. `createInitialState()` sets it to `null` in the `conversation` block. `actions.conversation` gains `setLastUserMessage(lastUserMessage: string | null)`.
- `src/turn.ts`: in `runTurn`, inside the existing `if (userInput !== null)` branch that calls `appendUserMessage(userInput)`, call `actions.conversation.setLastUserMessage(userInput)`. This is the only write site in `src/`.
- `runTurn(null)` is the Mail turn. It writes no user input, so the field keeps its old value.
- `prepareStep` stages a Mail letter with `appendUserMessage(mailText)`. That call does not touch the field.
- The value is the string `runTurn` receives: the expansion of a custom Slash command, the transcription of `/record`, and one message of the **Message queue**, never the typed line.
- `src/conversation.ts`: `beginConversation()` sets the field to `null`, which is what `/new` runs. `restoreConversation()` sets it to `null`, which is what a **Fork** runs.

## Acceptance criteria

- `runTurn("hi")` leaves `getState().conversation.lastUserMessage` equal to `"hi"`.
- On a conversation whose field is `"hi"`, `runTurn(null)` leaves it `"hi"`.
- When the Turn stages a Mail letter, the field keeps the value from the last user input.
- `beginConversation()` sets the field to `null` on a conversation that held a value.
- `restoreConversation({ messages, summaries, transcript })` sets the field to `null`.
- No file outside `src/state.ts`, `src/turn.ts`, `src/conversation.ts` and their test files changes.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/state.ts`, `src/state.test.ts`
- `src/turn.ts`, `src/turn.test.ts`
- `src/conversation.ts`, `src/conversation.test.ts`
