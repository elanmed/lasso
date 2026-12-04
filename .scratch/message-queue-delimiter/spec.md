# A whole-line message queue delimiter

The **Message queue** splits the editor input on a delimiter line. Today `parseInputFromEditor` does a bare `editorInputValue.split(messageQueueDelimiter)` on a config value that ends with `"\n"`, so the delimiter matches anywhere in the text, not on its own line. `README.md` says "a line containing exactly the delimiter", and `messageQueueDelimiter: "\n"` validates and splits every line.

The delimiter becomes a bare token, matched against a whole line:

- The config value is the token itself, `".."` by default, with no trailing newline. A value that is blank, contains `\n`, or carries leading or trailing whitespace is rejected by the schema.
- A line whose trimmed content equals the token is a boundary. The boundary line and its newline are consumed, so `..` on the first line of the editor is a boundary too and the README's "a delimiter line with nothing but the delimiter sends nothing" holds literally.
- A message keeps its own bytes, as [`blank-messages`](../blank-messages/issues/01-blank-lines-are-not-messages.md) settled. Only the boundary lines are removed.
- The rest of the queue is rebuilt with `rest.join(`${token}\n`)`, so re-opening the editor reproduces the queue and appending keeps working.
- The slash-command split stays where it is, downstream of the delimiter split.

A shorter token is the point: `..` is two presses of one unshifted key. Whole-line matching is what makes it safe — a line ending in `will` no longer splits, and no token can match mid-word.

Values that used to work do not: `messageQueueDelimiter: "l---\n"` fails validation, and because [the config loader drops a file that fails validation](../../src/config.ts) the whole settings file falls back to its defaults with a warning. Accepted — pre-1.0, and the new rule is the one the README already promised.

No ADR: the parsing contract the README states does not change, the code is being made to match it. No `GLOSSARY.md` entry: **delimiter** stays ordinary vocabulary here.
