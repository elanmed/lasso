# A whole-line message queue delimiter

Type: task
Status: resolved

## Goal

The delimiter in the editor input matches a whole line, and its default is `..`.

## Behavior

- `src/schemas.ts` — `MessageQueueDelimiterSchema` becomes a `z.string()` refinement rejecting a value that is empty, contains `"\n"`, or is not equal to its own `trim()`. Internal spaces stay allowed. `defaultConfig.messageQueueDelimiter` becomes `".."`.
- `src/app.ts` — `parseInputFromEditor` stops calling `.split(messageQueueDelimiter)`. It walks the editor value line by line, keeping the line ending on each line, and starts a new chunk whenever `line.trim()` equals the token, consuming that line whole. The existing `filterIfNotBlank` still drops blank chunks, and the slash-command split below it is unchanged.
- The chunk before a boundary keeps the newline that preceded the boundary line, so a surviving message is byte for byte what the user typed: `"first\n..\nsecond\n"` yields `"first\n"` and `"second\n"`.
- The queue is rebuilt for prefill with `` rest.join(`${token}\n`) ``. The leading `"\n"` is deliberately absent: every chunk but the last already ends with one, so a leading newline would insert a blank line before each delimiter on every re-open.
- `src/commands.ts` — the transcription append becomes `` `\n${delimiter}\n${transcriptionInput}` `` so the transcription lands after a whole delimiter line.
- `README.md` — the message queue section states the `..` default, whole-line matching, and `messageQueueDelimiter: ".."` in the example; the config table row, the `settings.yaml` example and the feature bullet carry the same value.
- `CHANGELOG.md` — one `Unreleased` bullet that names the break: the delimiter is a bare token with no trailing newline, `..` is the default, and a value like `"l---\n"` is rejected and takes the rest of that settings file down with it.

## Acceptance criteria

- `getState().config.messageQueueDelimiter` is `".."` with no config file present.
- `"first\n..\nsecond\n"` returns `"first\n"` and leaves the editor holding `"second\n"`.
- `"..\nsecond\n"` returns `"second\n"`: a boundary on the first line is a boundary.
- `"..\n"` returns null, clears the editor, and writes no transcript entry.
- `"first\n..\n\n..\nsecond\n"` returns `"first\n"` then `"second\n"`, with no `"\n"` message between them.
- `"first\n  ..  \nsecond\n"` splits: the line is trimmed before it is compared.
- `"a\n..\nb\n..\nc"` returns `"a\n"`, `"b\n"`, `"c"`, and after the first call the editor holds `"b\n..\nc"`.
- `"check the config will\nload fine\n"` returns unchanged as one message, where `"ll\n"` or `"l---\n"` used to split mid-word.
- A `l---` line is no longer a boundary; it stays in the message.
- The schema accepts `".."` and `".. .."`, and rejects `""`, `"..\n"`, `" .."` and `".. "`.
- With the editor holding `"draft\n"`, a transcription appends to `"draft\n\n..\n[Message transcribed; may contain errors] hello from the mic"`.
- `./agent-pnpm-run.sh ci` passes; `./agent-pnpm-run.sh cloc` figures update `README.md` if either count crosses a hundred boundary.

## Files

- `src/schemas.ts` — delimiter schema, default
- `src/app.ts` — whole-line split and rejoin
- `src/commands.ts` — transcription append
- `src/app.test.ts`, `src/config.test.ts`, `src/state.test.ts`, `src/commands.test.ts` — the cases above and the fixtures that hardcode `l---`
- `README.md`, `CHANGELOG.md`

## Comments

Grilling, 2026-12-02. Decisions, settled in order:

- **Whole-line matching** is the root decision: the code is made to match what `README.md` already promises, rather than picking a token safe enough to survive substring matching. It is what lets the token be short at all — `ll\n` split `"check the config will\nload fine"` into `"check the config wi"` and `"load fine\n"`.
- **`\nll\n` was considered and rejected**: anchoring through the config string breaks "a delimiter line with nothing but the delimiter sends nothing" for a file that starts with the token, and leaves `messageQueueDelimiter: "\nll\n"` unreadable.
- **`..`** beats `--` (reads as a rule while editing), `.` (invisible in the buffer, one stray Enter from a silent split) and letters (a whole line of `ll` does occur in pasted shell transcripts).
- **Strict validation, no normalising**: the token is one line, non-blank, with no surrounding whitespace. An upgrading user's `"l---\n"` fails, and since the loader discards a file that fails validation, their whole settings file falls back to defaults. Accepted: pre-1.0, and a loud failure beats a token that never matches.
- **Nothing is trimmed out of a message**, following [`blank-messages`](../blank-messages/issues/01-blank-lines-are-not-messages.md): the boundary lines go, the rest is byte for byte.
- **Join string corrected during the grilling**: the first answer was `` `\n${token}\n` ``, which is wrong — chunks keep the newline that preceded each boundary, so the join adds only `` `${token}\n` ``. A leading newline would put a blank line before every delimiter each time the editor re-opens.
- **Paper trail**: this spec and issue only. No ADR, since the documented parsing contract does not change.

## Answer

The delimiter is a bare token, `..` by default, matched against a trimmed whole line. The boundary line and its newline are consumed, the queue is rejoined with `` `${token}\n` ``, and the transcription append gained the newline that follows the delimiter.
