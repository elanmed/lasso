# Tool names that two MCP servers both supply

`getMcpTools()` merges every server's tool set into one record with `Object.assign`, so a later server's `search` silently replaces an earlier server's `search`: the model can only call one of them, and nothing says which one it lost. A server exposing a name the harness already uses, `bash` or `send_mail`, does the same to a **Builtin tool**, and `isBuiltinToolName` still routes that call's presentation through the harness's own tool, so the printed line describes one tool while the model called another.

The fix is not to detect any of this. Every MCP tool's model-visible name carries the server that supplied it — `search__context7` — so two tools can never arrive at the model under the same name.

## The name

`${toolName}__${serverKey}`, where the server key is the config key: `search__context7`, `create_issue__linear`. Tool name first, so a reader scanning a list of tools still scans it by what the tool does, and the server is the qualifier at the end. Double underscore, because a single one is everywhere inside tool names already and `create_issue_linear` would be ambiguous to the eye.

Nothing parses a name back apart. The server is recoverable from the last `__`, but no code recovers it: `/mcp` groups by server, the printed call line shows the whole name, and the prompt section is headed with the server already.

## Unconditional, not only on collision

Rejected: suffix only the tools that more than one server supplies, or that a builtin name shadows. It needs a counting pass over every set before anything can be renamed, a builtin check against `isBuiltinToolName`, and — the part that decides it — a tool's name stops depending on its own server and starts depending on its neighbours. Adding an unrelated server renames an existing tool in the same edit, so the model's tool list churns on a change the user did not make to that server, and a skill, prompt or instruction file that names the bare tool breaks for a reason nobody wrote down. Unconditional keeps one rule: a tool's name is its own server's name plus the tool's.

The cost is `__` plus a config key on every MCP tool, in its definition and in every call the model writes. Accepted: config keys are short by nature, and a predictable name is worth more than the characters.

## One record

The suffix is applied in `initMcpState`, as the sets are collected, so `state.mcp.toolSets` holds the model-visible names. Everything downstream reads that record and knows nothing about the scheme: `getMcpTools()`, `stringifyTools()`, `getMcpStr()`'s `### server` sections, `printMcps()`, and the `/reload` diff.

Rejected: suffixing inside `getMcpTools()` at call time. `/mcp` and the prompt section would then document bare names that the model does not have, which is the bug this spec is about, arriving through the back door.

## Nothing is stripped

The suffix shows everywhere: the tool definition, the `/mcp` listing, the prompt section, the printed call line. `⚙ search__context7: {"query":"x"}`.

Rejected: stripping it in `presentToolCall` so the line reads `[context7] search`. That is the shape [the superseded prefix spec](../mcp-tool-call-prefix/spec.md) argued for, and it costs a helper and a second name format to hide a suffix the model is calling by anyway.

`/mcp` gains no prose explaining the suffixes: a heading that says `### context7` above `search__context7` is legible without one, and this is a listing, not a tutorial.

## What this deletes

The prefix spec's work is retired by this one. `ba2af26` gave every MCP tool call a `[server]` label read from a new `McpState.toolOwners` map, with `[unknown-mcp]` for a name no server owned. Once the name carries the server, both say what the name says: `presentToolCall` prints the tool name as it is, `toolOwners` leaves `McpState`, and the fallback goes with it.

That is the honest account of the trade. A label put the server in a fixed column for the reader; a suffix puts it in the name for the model as well, and one of the two had to be the place it lives.

## Out of scope

- Conversation history recorded before this change still names `search`, not `search__context7`. It is stored text; it stays.
- A config key containing `__` makes a split ambiguous. Nothing splits names, so nothing here depends on the answer.
- Renaming the harness's own tools, or giving builtins a namespace of their own.
- Reporting a collision to the user. With every name suffixed there is nothing left to report.
