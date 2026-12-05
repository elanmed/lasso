# Keep a tool call and its results in one chunk

Type: task
Status: resolved

## Goal

`splitMessagesToCompact` stops cutting a **Conversation** between a tool call and the results that answer it, so each summariser call receives complete pairs.

## Behavior

- `splitMessagesToCompact(messages: ModelMessage[]): ModelMessage[][]` — messages in, message chunks out. It no longer stringifies; `getConversationSummary` does that with `removeMediaReplacer` and `space: 0`, joined by `"\n"` inside the same JSON fence as today.
- A **unit** is an assistant message that carries tool calls plus the `role: "tool"` messages that immediately follow it; every other message is a unit of its own.
- Chunk boundaries fall only on unit boundaries, so a chunk never starts with a `role: "tool"` message and never ends with a call that has no results.
- Fitting is unit-aware greedy: a unit is added whole, and when it does not fit while the chunk is non-empty, the chunk closes *before* the unit. The budget therefore overflows only for a unit that alone exceeds `availableTokensToCompact`, which the splitter already tolerates by giving it a chunk of its own.
- `summarizeConversation` keeps advancing by the chunk's message count, so `unsummarizedOf` sees the correct remainder.
- The `// TODO: avoid splitting tool calls and tool results` comment at `src/compaction.ts:277` is deleted.
- `getConversationSummaryPrompt` is unchanged.

## Acceptance criteria

- With a budget that forces a cut between a tool-call message and its results, the call and all of its results land in one chunk, and the boundary falls before the call.
- A call with two results never has one result in a different chunk from the other.
- A unit larger than the budget is one chunk and does not absorb its neighbour.
- The chunks concatenate to the input messages, in order, with nothing dropped or duplicated.
- Every chunk, as rendered into the summary prompt, contains each tool call together with all of its results.
- A message sequence of `user`, `assistant` with two tool calls, two `tool` results, `assistant` text splits the same way at a generous budget as it does today — one chunk.
- `compaction.test.ts` covers the forced boundary through `splitMessagesToCompact` and once through `summarizeConversation`, and a helper that builds a tool call plus its results goes in `test-helpers.ts`.

## Files

- `src/compaction.ts` — the splitter, `getConversationSummary`'s parameter
- `src/compaction.test.ts` — the four existing splitter tests now assert `chunks.flat()` against `messages`, plus the pairing cases
- `src/test-helpers.ts` — the tool call/result fixture helper

## Comments

Grilling, 2026-11-30. Five decisions:

- **Harm**: nothing throws. A cut inside a pairing hands the summariser an orphan call in one chunk and an orphan result in the next, so the summary is quietly wrong — and the summary is the durable record later turns read.
- **Boundary rule**: pairing only, expressed as "never cut before a `role: "tool"` message". Not whole steps (the message array does not mark where a step ends) and not whole turns (a turn can carry a tool result that alone exceeds the budget, so the pairing rule would be needed underneath anyway).
- **Fitting**: unit-aware greedy, so the budget is not blown by the results of a call that was already added, which would fail the `generateText` call and stop compaction partway.
- **Seam**: message chunks out of the splitter, stringification left in `getConversationSummary` with `removeMediaReplacer`.
- **Prompt**: unchanged; fragments are expected because each chunk is summarised independently and merged later by `getMergedSummaries`.

Verified on the way: `ai@7` models tool results as `ToolModelMessage` (`role: "tool"` with `tool-result` parts), which is the shape the repo's own fixtures already use, so the role check is the real predicate.

Re-run `./agent-pnpm-run.sh ci` and `./agent-pnpm-run.sh cloc`; update the README line counts if either has crossed a nearest-100 boundary.

## Answer

`splitMessagesToCompact` returns `ModelMessage[][]`. `getMessageUnits` groups an assistant message that carries a `tool-call` part with the `role: "tool"` messages that follow it, and greedy fitting adds a unit whole or closes the chunk before it. `getConversationSummary` stringifies the chunk itself with `removeMediaReplacer` and `space: 0`, joining with a newline inside the same JSON fence. `makeToolCallMessages` in `test-helpers.ts` builds the call plus its results, `getCapturedMessageContent` reads a captured prompt, and README line counts moved to ~9,900 and ~22,700.
