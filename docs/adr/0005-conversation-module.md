# The conversation module owns the message history and its persistence

The invariant that `messages[i]` below `summaries.length` is the assistant projection of `summaries[i]` was written four times: in the `setMessages` and `setSummaries` actions, which cached an `unsummarizedMessages` field on the state slice, in `compactConversation`, which sliced it again to find what was left to summarize, and in `applyCompaction`. Persistence was a third party to the invariant: `syncSessionFile` took each of `messages`, `summaries` and `transcript` as an optional argument defaulting to global state, so every caller paired arrays by hand and a caller that passed one field re-read the others. `src/conversation.ts` is now the only way in: `append`, `compact`, `reset` and `restore` mutate and persist in one call, `getUnsummarizedMessages` and `projectSummaries` are the invariant, and the session-file write is a private `persist` the mutating calls run once.

## Considered Options

- **Keep `syncSessionFile` and pass all three arrays explicitly at every call site** — the defaults disappear, but callers still pair a messages array with the summaries it is supposed to match, which is the mistake the invariant exists to prevent.
- **Move `messages`, `summaries` and `transcript` out of `state.ts` into a value object** — `tokens.ts` reads the messages for every token estimate and hundreds of test lines seed state through `actions.conversation.setMessages`, so the value would have to be threaded through both. The module stays an interface over the existing slice instead.
- **Let `append` return the new arrays and leave the write to the caller** — keeps the write out of the module, but puts the pairing and the ordering back at ten call sites.

## Consequences

`unsummarizedMessages` is gone from the state slice: it is computed from `messages` and `summaries` at read time, so the two cannot disagree. `restoreConversation` deliberately does not persist, because resume must not rewrite the file it just read. `toolEditDiffs` stays on the state slice, since it is per-turn scratch rather than conversation history. `actions.conversation.setMessages` and its siblings remain public, so tests still seed the conversation directly; only production code is held to the module.
