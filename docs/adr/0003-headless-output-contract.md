# Split headless output between stdout and stderr

A **Headless session** exists to be piped, so stdout carries the answer and nothing else, while warnings and errors go to stderr where they cannot corrupt the answer. Everything else the interactive harness prints — tool calls, diffs, loading frames — is dropped rather than redirected, because it is decoration for a human watching a terminal and there is no human here.

## Considered Options

- **One stdout stream with prefixes** — callers would have to filter `⚠` and `‼` lines out of the answer themselves, which makes the common case (`> answer.txt`) wrong by default.
- **Redirect everything to stderr** — keeps stdout clean, but a caller that only wants to surface failures now gets tool output interleaved with them, and cannot tell a failure from a `cat` result.
- **A `--json` mode with structured fields** — more precise, but it moves the parsing burden to callers and buys nothing until something needs the tool transcript, which nothing does yet.

## Consequences

The split is decided by the printer, not by inspecting colour or stream: `buildColorPrint` takes `{ isDiagnostic }`, and only `print.error` and `print.warning` set it. Tool output is therefore unavailable to a headless caller — reaching it means asking the agent to repeat it in its answer, which is a limitation worth remembering before adding a verbosity flag.
