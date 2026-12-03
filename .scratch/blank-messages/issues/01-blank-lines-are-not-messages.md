# Blank lines are not messages

Type: task
Status: resolved

## Goal

A message may contain blank lines anywhere, but a chunk of the editor input that is **only** blank lines is not a message and never reaches the **Agent**.

## Behavior

- `parseInputFromEditor` in `src/app.ts` drops every chunk that is blank after trimming. The predicate is `str.trim().length > 0`, so `"\n"`, `"\n\n"` and `"   \n"` all go, while a chunk with any non-whitespace character stays whole.
- Nothing is trimmed out of a message that survives: the chunk goes to the **Conversation** byte for byte, trailing newline included, because the predicate decides whether a chunk is a message, not what a message is.
- `filterIfLength` is renamed to `filterIfNotBlank` and its body becomes the trim check. It stays in `src/app.ts`; it is private to the module.
- The second call site, `smallerChunks.filter(filterIfLength)` after the slash-command split, becomes `filterIfNotBlank` too. It does see a blank chunk: a blank line before a known slash command is flushed from `tempBuffer` into a chunk of its own, so deleting the filter would send it.
- No guard is added to the turn loop or anywhere downstream. `parseInputFromEditor` is the only producer of queued messages, so a second guard would be dead code.
- `README.md`'s Message Queue section is not touched. It already says empty lines between messages are ignored; this makes the code match the doc.

## Acceptance criteria

- With the editor holding `"first\nl---\n\n"`, the first call returns `"first\n"`, no `"\n"` message is left queued, and the editor input is null.
- With the editor holding `"first\nl---\n\nl---\nsecond\n"`, the two returned messages are `"first\n"` and `"second\n"` — never `"\n"` — and each appears once as a **Sent** entry in the **Conversation**.
- With the editor holding `"l---\n\n"`, the call returns null and no transcript entry is written.
- With the editor holding `"first\nl---\n\nsecond\n"`, the second message is exactly `"\nsecond\n"`: leading blank line, trailing newline, unchanged.
- With the editor holding `"first\nl---\n   \n"`, the space-only chunk is dropped.
- With the editor holding `"\n/cwd\n"` and `/cwd` a known command, the call returns `"/cwd\n"` and leaves nothing queued; the blank line before the command is not a message.
- `src/app.test.ts` covers the cases above; `./agent-pnpm-run.sh ci` passes.

## Files

- `src/app.ts` — `filterIfLength` becomes `filterIfNotBlank` with a trim check, at both call sites
- `src/app.test.ts` — the blank-chunk cases above

## Comments

Grilling, 2026-12-02. Decisions, settled in order:

- **Problem**: `filterIfLength` keeps any chunk of length 1 or more, so a blank line after a delimiter becomes a message of its own and burns a turn on nothing. `"l---\n\n"` sends `"\n"` instead of returning null. The README already promises these are ignored.
- **What counts as empty**: `trim().length > 0`, so one, two and space-only blank lines are all dropped. Dropping only exact `"\n"` would leave `"\n\n"` and `"   \n"` sending.
- **Blank lines are content**: a surviving message is passed through byte for byte, leading blank line and trailing newline included. The predicate decides whether a chunk is a message at all; it does not decide what a message is.
- **One predicate, one site**: the helper stays private to `app.ts` and is renamed rather than moved. The second call site is deleted instead of updated, because no input can reach it — the delimiter filter upstream has already removed every blank chunk.
- **No downstream guard**: the parse layer is the only entry point for a queued message, so a second check in the turn loop would be code that cannot run.
- **Paper trail**: this issue only. No ADR — a one-line predicate whose trade-off is visible at the call site. No `GLOSSARY.md` change — "message" and "delimiter" are ordinary vocabulary here, not new domain nouns.

Rejected along the way: trimming every message before it is sent (changes text the user wrote, beyond the reported bug), stripping only the leading blank lines of a message (same, and "blank lines are content" is simpler to state), a `filterIfNotBlank` moved to `src/utils.ts` (churn for a predicate with one call site), a turn-loop guard (dead code), fixing only the editor path and not naming the transcription producer (a future reader would treat the editor as the sole source), and dropping the trailing newline from a message (it is part of what the user typed).

Review, 2026-12-02. Two claims in this ticket did not survive the code. The second call site after the slash-command split does see a blank chunk — a blank line before a known slash command is flushed from `tempBuffer` as its own chunk — so the filter is updated rather than deleted, and a case covers it. The transcription claim was wrong: `recordAndTranscribeInput` returns null on an empty transcription, so that producer never yields a blank chunk.
