# Bounded Tool output

## Problem Statement

A **Tool** call's result enters the **Conversation** at full size. A noisy `bash` command, a large JSON fetch or a long resource read costs its whole size in tokens on every subsequent step of the **Turn**, and stays in the window until **Compaction** runs near the limit. Nothing about a 300 KB build log is worth that: the agent reads it once, and the cost is paid for the rest of the session.

`web_fetch_html` already knows this and spills a large page to a file, leaving a sentence that says where it went — the only tool that does.

## Solution

Every text result a **Tool** returns is bounded to 10,000 approximate tokens before it becomes part of the **Conversation**. When a result exceeds the budget, the full text is written to a file under the harness's state directory, and the result starts with one pointer line that says how much is shown, of what total, and where the whole thing lives. Under the budget, nothing changes.

Command output keeps its end — the errors and the exit summary are at the tail — and documents keep their start. `web_fetch_html`'s hand-rolled spill logic is folded into the same mechanism: one budget, one spill directory, one sweeper, one pointer line.

## User Stories

1. As an agent, I want a huge `bash` result bounded to a readable window, so that one noisy command does not crowd out the rest of my session.
2. As an agent, I want the bounded window to keep the end of command output, so that I still see the failure that made me run it.
3. As an agent, I want the first line of a bounded result to tell me how many lines were shown of how many, so that I know how much I have not seen.
4. As an agent, I want that first line to give me the path of the full text, so that I can read the rest with `bash` when I need it.
5. As an agent, I want documents I fetch (a skill, a resource, a JSON endpoint) to keep their beginning, so that the structure I need is in the window.
6. As an agent, I want `bash`'s stdout and stderr bounded separately, so that a huge stderr does not evict a successful stdout and the result stays readable.
7. As an agent, I want a single line longer than the whole budget to still show something, so that a minified file does not arrive as a pointer and nothing else.
8. As an agent, I want results under the budget to arrive unchanged, so that ordinary work is unaffected.
9. As an agent, I want a **Subagent**'s and a read-only session's oversized results spilled too, so that a researcher's big command output is not lost just because it may not write to the project.
10. As an agent, I want an error or a listing that happens to be enormous to be bounded as well, so that no tool result can blow the budget.
11. As a user, I want a spilled file to be deleted after a day, so that the state directory does not grow forever.
12. As a user, I want the harness not to fail a tool call because it could not save the spill file, so that a successful command still gives the agent something.
13. As an agent, I want to be told when the spill file could not be saved, so that I do not go looking for a path that is not there.
14. As a developer, I want one place that bounds a result, so that a **Tool** added later cannot forget it.
15. As a developer, I want one spill directory and one sweeper, so that `web_fetch_html`'s spilled pages and spilled tool output share the same lifecycle.
16. As a user, I want the token budget stated in one constant that matches what `web_fetch_html` already used, so that the window size is comparable to the rest of the context accounting.

## Implementation Decisions

- **One bounding step at the tool-definition seam.** A tool's text result passes through one shared bounder by construction, before it becomes a tool result the model sees; a **Tool** added later inherits it. `read_image`'s binary result is the only one not bounded. The bounder is not applied later, to messages already in the **Conversation** — the **Conversation** keeps exactly what the model saw.
- **One budget, in tokens.** 10,000 approximate tokens, converted to characters with the existing char/token approximation used for context accounting. One constant, shared with the `web_fetch_html` inline rule it replaces.
- **One direction parameter.** Head by default, for document-like results (`web_fetch_json`, `mcp_read_resource`, `load_skill`, listings, errors). Tail for command-output results (`bash`, `read_process_output`), where the end of the text is what the agent is looking for.
- **Structured results are bounded field by field.** `bash` returns stdout and stderr as JSON; each field is bounded on its own before serialisation, so the JSON the model sees stays valid and one field cannot evict the other.
- **Cuts land on line boundaries.** The window is a whole number of lines; the pointer line reports the range shown and the total line count. When the first line alone exceeds the budget, the window is a partial line taken from the correct end of it.
- **The pointer is the first line of the result**, one fixed template for every tool: `[Truncated: showing lines <first>-<last> of <total>. Full output at <path> — read it with bash.]`. The partial-line case names the size instead of a line range. Under budget, no pointer line and no change to the text.
- **One spill function, one directory, one sweeper.** The spill function creates the directory if needed, writes the text and returns the path; the directory is the one the state directory already held for `web_fetch_html`'s pages, since it now holds every kind of spill; files are named from the tool and a timestamp; one sweeper deletes any file in that directory whose timestamp is over a day old, whatever its extension. `web_fetch_html`'s own write, filename and message go.
- **Spilling works in read-only sessions.** The spill is harness state, not a write into the project; read-only governs the user's tree.
- **A failed spill does not fail the call.** The bounded window is still returned; the pointer line says the full output could not be saved and why.
- **`web_fetch_html` returns its markdown.** It no longer measures tokens, chooses an inline or file response, or writes a file; the seam bounds and spills it like any other result, and its printed line no longer announces a threshold.
- **Nothing else about a tool result changes**: not its description, schema, error strings, `isError`, or printed output.

## Testing Decisions

Good tests here assert what the model receives, not how the text was cut: the pointer line, the window, and where the file ended up.

- The bounder is a pure function of text, direction and budget, so it is tested directly across the cases that matter: under budget unchanged, head cut, tail cut, a cut that would land mid-line rounding to the boundary, a single line longer than the budget, exactly at the budget, and the pointer line's text in each case.
- The spill function and sweeper are tested with the fs mock: directory created when absent, file written, timestamp-named files swept across extensions, files with unreadable names left alone, and the error the spill returns when writing fails.
- At the tool level the tests read the result the model sees: an oversized `bash` call yields a pointer line, a valid JSON payload with both fields bounded from the tail; an oversized `web_fetch_html` yields a pointer line and the head of the markdown; a read-only session spills; a failing spill keeps the window and changes the pointer line; results under budget are byte-for-byte what they were.
- Prior art: the tool tests for each tool's result and output conversion, and the fs-mocked path and storage tests.

## Out of Scope

- The 1 MB `maxBuffer` on `bash` and everything about how much a **Background process** retains; only what reaches the model is bounded.
- **Compaction**: keeping more recent raw tokens and carrying file state forward is a separate spec.
- Subagent **starting context**, tool allowlists and a subagent-specific system prompt (separate spec).
- Structured subagent results via `wait` or `schema` (separate spec).
- Prompt caching, cache warming and cache-miss accounting (not in scope).
- Any config setting for the budget, and any retention policy other than the one-day sweep.
- Bounding or rewriting messages already in the **Conversation**, or any transformation at request time.

## Further Notes

Numbered 1 in the list of borrowings from pi in `harness-comparison-lasso-vs-pi.md`. Where this differs from pi: pi bounds in lines and bytes (2000 lines / 50 KB) and keeps those limits per tool; here the budget is one token count comparable to the context accounting, and the spill directory, sweeper and pointer line are shared with a tool that already spilled for its own reasons.
