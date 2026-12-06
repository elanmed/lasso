# Suffix every MCP tool's name with its server

Type: task
Status: ready-for-agent

## Goal

Every MCP tool the model can call is named `${toolName}__${serverKey}`, so no two tools reach it under the same name and no server can replace a **Builtin tool**. The printed call line shows that name unchanged.

## Behavior

- `src/mcp.ts`: once `initMcpState` has collected every server's tool set, it renames each tool to `` `${toolName}__${serverName}` `` before storing the sets, so `state.mcp.toolSets` holds the model-visible names. A tool set that arrives with a name already carrying a suffix is suffixed again, because nothing parses names apart.
- `src/state.ts`: `McpState.toolOwners` is removed, along with its `{}` initialisation and the loop in `setClientsAndToolSets` that fills it.
- `src/tools.ts`: `presentToolCall`'s non-builtin branch prints `toolCall.toolName` alone — no bracketed label and no `[unknown-mcp]` fallback.
- `src/mcp.test.ts`: a case where two configured servers both expose `search` asserts `getState().mcp.toolSets` holds `search__first` and `search__second` under their server keys; a case where a server exposes `bash` asserts it arrives as `bash__server`.
- `src/tools.test.ts`: the `[context7]` and `[unknown-mcp]` cases become one case asserting `` `${BLUE}⚙ ${BOLD}mcp_tool__context7${BOLD_RESET}: ${RESET}${GREY}{"a":1}${RESET}\n` `` for an MCP tool call; the `stringifyTools` case asserts the suffixed key.
- `src/state.test.ts`: the `toolOwners` case is deleted.
- `getMcpTools()`, `getMcpStr()` and `printMcps()` are unchanged; they read the suffixed record already.

## Acceptance criteria

- Two servers that both expose `search` give the model two callable tools, `search__first` and `search__second`.
- A server that exposes `bash` no longer replaces the harness's `bash`.
- A printed MCP tool call shows the suffixed name and no label.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/mcp.ts` — the rename in `initMcpState`
- `src/state.ts` — `toolOwners` removed
- `src/tools.ts` — `presentToolCall`'s fallback branch
- `src/mcp.test.ts`, `src/state.test.ts`, `src/tools.test.ts`
