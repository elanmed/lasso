# Print the MCP server's name in a tool call

Type: task
Status: resolved

## Goal

A tool call that an MCP server supplies prints the server's config key instead of `[mcp]`, and a tool the harness cannot attribute prints `[unknown-mcp]`. The line reads `⚙ [context7] mcp_tool: {"a":1}` and `⚙ [unknown-mcp] mcp_tool: {"a":1}`. Nothing else about the line changes, and nothing about what the model sees changes.

## Behavior

- `src/state.ts`: `McpState` gains `toolOwners: Record<string, string>`, initialised to `{}` beside `toolSets`.
- `actions.mcp.setClientsAndToolSets` fills it in the same pass that stores `toolSets`: for each `[serverName, toolSet]` of `Object.entries(toolSets)`, every tool name in that set maps to `serverName`. Iterating `toolSets` in insertion order gives the same winner as the `Object.assign` loop in `getMcpTools()`, which walks `Object.values(toolSets)`.
- `src/tools.ts`: `presentToolCall`'s non-builtin branch prints ``[${getState().mcp.toolOwners[toolCall.toolName] ?? "unknown-mcp"}] ${toolCall.toolName}``. The literal `[mcp]` disappears.
- `src/tools.test.ts`: the existing case at "prints the [mcp] prefix for mcp tool calls" becomes the server-name case, with `toolOwners` seeded so the call has an owner, and its expectation is ``${BLUE}⚙ ${BOLD}[context7] mcp_tool${BOLD_RESET}: ${RESET}${GREY}{"a":1}${RESET}\n``. A second case leaves `toolOwners` empty and asserts the same line with `[unknown-mcp]`.
- No prompt text, changelog or README change is part of this ticket.

## Acceptance criteria

- A call to a tool whose name is in `toolOwners` prints that owner's server key in the bracketed label.
- A call to a tool name absent from `toolOwners` prints `[unknown-mcp]` in the bracketed label.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/state.ts` — `McpState.toolOwners` and its write
- `src/tools.ts` — the `presentToolCall` label
- `src/tools.test.ts`

## Comments

`toolOwners` is filled inside `setClientsAndToolSets` rather than in `initMcpState`, so the map is derived from the same `toolSets` record that is stored and walks it in the same order `getMcpTools()` merges it. A tool name two servers both claim therefore reports the same server the model's merged tool came from, without the print path reproducing the merge rule.

The two `presentToolCall` cases seed the map through `setMcpClients`, so the unowned case exercises an empty map rather than a reload that dropped the server mid-turn.
