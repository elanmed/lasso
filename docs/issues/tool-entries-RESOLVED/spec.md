# Each Tool is one entry

What the harness knows about a **Tool** is spread over five places in `src/tools.ts`. Its description and schema sit inside a `tool({...})` object nested in a `presented(...)` wrapper that supplies `presentCall` (`src/tools.ts:576-664`, `835-1045`); its membership in the offered set is decided by which of four spread buckets the entry joins (`mcpResourceTools`, `mailAndSessionTools`, `backgroundProcessTools`, `subagentTools`) and by `createSubagentSafeTools` (`src/tools.ts:576`); the read-only refusal for writes sits inside bash's `execute` (`src/tools.ts:618`) while the withholding of tools from a read-only session sits in `getActiveHarnessTools` (`src/tools.ts:1105`); and bash's post-call step — diff the temp files it wrote, unlink them — lives outside the entry, in `settleToolCall`'s `if (toolName !== "bash") return` (`src/tools.ts:1081`).

The names disagree as well: the set a read-only session is offered is assembled by a builder called `createSubagentSafeTools`, so "subagent-safe" and "read-only" are the same flag spelled two ways. Adding one Tool means editing an entry, a presenter, a bucket, and — if it writes — a `settleToolCall` arm, and the tool's name is repeated as a string literal in the presenter's `toolPrint` call.

## Solution

One table keyed by tool name, one entry per Tool, where the entry is everything the harness needs:

- `description` and `inputSchema` — what the model is shown;
- `execute` — what runs, with the abort signal;
- `presentCall` — how the call prints, every Tool having one;
- `settleCall` — what runs when the call ends, only bash setting it;
- `availableInReadOnly` — whether a read-only session is offered the Tool.

The module's outward functions keep their names and shapes: `getBaseAgentTools()`, `getActiveHarnessTools()`, `presentToolCall()`, `settleToolCall()`, `isBuiltinToolName()`, `stringifyTools()`. Each of them reads the one table: the read-only view is the entries with `availableInReadOnly`, presentation and settling are lookups, and `presented(tool(...), presentCall)` and the four spread buckets are gone.

## Decisions

- **One entry, flat.** `presented(tool({...}), presenter)` becomes a single record: the harness passes `description`, `inputSchema` and `execute` on to the model and keeps `presentCall` and `settleCall` for itself.
- **The name appears once, as the key.** A presenter takes the name from the table rather than repeating `"bash"` as a literal beside the key it already lives under.
- **Availability is one field, not four buckets.** `availableInReadOnly: boolean`; `baseAgentTools` is the entries where it is true and the harness view is all of them. `createSubagentSafeTools` and the bucket spreads go, and with them the "subagent-safe" name that meant "read-only".
- **Both halves of the read-only rule meet in one entry.** bash is offered in a read-only session and its own `execute` refuses `create-update-delete`; both facts are in bash's entry, and the refusal still reads `getState().terminal.isReadOnly` at call time, because the setting is chosen by argv and is not known when the table is built.
- **The output adapter is the builder's argument.** Entries that print their own progress (web fetch) take the `ToolOutput` the harness prints through, so the table is built by one function taking `{ output }` rather than by a bucket builder only some entries pass through.
- **Settling is the entry's.** `settleToolCall` looks the entry up and calls its `settleCall` when it has one; a Tool with no `settleCall` settles to nothing. Only bash sets it today; the diffing itself stays in `createToolCallDiffer` and is handed in through the context.
- **Key order is preserved.** The order entries appear in the table is the order the model and `/tokens` see, so the current order of the tool names does not change.
- **Nothing the model sees changes.** Descriptions, schemas, error strings and the `toModelOutput` for `read_image` stay verbatim.

## Testing Decisions

The existing suites keep testing through the module's interface, which is the point of the deepening: the tool-set suite asserts the key list of the read-only and harness views and their order, the read-only suite asserts bash is offered and only its write input is refused, `presentToolCall` asserts each presenter's printed line and the unknown-tool fallback, and the differ suite asserts the diff and cleanup of bash's temp files.

Two tests are added where the interface now has something to say: a tool call for a Tool with no settle step settles to nothing without touching the differ, and a bash write call reaches its diff through `settleToolCall` with no name check in the way. No test reaches for the table's fields.

Prior art: the `TOOLS`, `bash in read-only mode` and `presentToolCall` suites in the tool tests.

## Out of Scope

- Splitting `src/tools.ts` by executor kind; the executors stay beside the table.
- Any change to a **Tool**'s description, schema, error string or output conversion.
- A new Tool, or a change to which Tools a read-only session is offered.
- The tool-call differ's snapshot, path filtering or diff presentation.
- Making the read-only setting a per-call argument to `execute`.

## Further Notes

No glossary term is needed — **Tool** already names the concept, and the entry is its implementation detail. No ADR is contradicted: ADR 0002's one-subagent-term decision and ADR 0012's registry record are untouched.
