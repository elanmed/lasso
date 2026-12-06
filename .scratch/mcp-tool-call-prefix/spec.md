# The MCP server's name in a tool call's prefix

A **Tool** that an MCP server supplies prints as `⚙ [mcp] mcp_tool: {"a":1}`. The bracket states a category — the harness has builtin tools, and everything else arrived over MCP — but the reader of that line already knows the tool is not builtin, because they just watched the **Agent** call something with a name they did not configure themselves. What they cannot tell from `[mcp]` is *which* server answered, and that is the fact the line already sits in the right place to carry.

So the prefix names the server: `⚙ [context7] mcp_tool: {"a":1}`.

**Superseded.** This spec was built in `ba2af26` and is now retired by [tool names that two MCP servers both supply](../mcp-tool-name-collisions/spec.md), which namespaces every MCP tool as `tool__server` and makes both the label and its `[unknown-mcp]` fallback say what the name already says. The code described below is removed; the reasoning stays as the record of what was tried first.

## The label

The shape stays as it is — gear, bracketed label, bare tool name, the call's input as compact JSON in grey. `[context7]` and `[mcp]` differ by one string, so the expectation in `src/tools.test.ts` moves by one string too, and the bracket reads the same way as the `[${model}] ${prompt}` that `launch_subagent` prints.

Rejected: dropping the brackets (`⚙ context7 mcp_tool: ...`). The brackets are what mark the leading text as a label rather than part of the tool name, and the tool name follows immediately.

Rejected: putting the server after the tool name. The reader scans for the tool first either way, but the server is the part that varies between two calls to similarly named tools, and it stays in a fixed column only in front.

## Where the name comes from

The server's name is the key the user wrote in `mcps`, which is the same key `/mcp` lists and the `/reload` diff heads each server with. It is always present, it is short, and it is what the user typed when they decided to run the server.

Rejected: `client.serverInfo.name`, the name the server reports at handshake. It is prettier — `Context7 MCP` rather than `context7` — but it is the server's own string: absent until the handshake completes, free to be long or to change between versions, and identical across two config entries that point at the same server, which would make two lines indistinguishable in the one case where the reader most needs them apart. `/mcp` prints it beside the config key already (`- context7 (Context7 MCP v1.2.0)`), so the name a user chose is never hidden, it just does not head every tool call.

## How the name reaches the print

By the time `presentToolCall` runs, the server is gone: `getMcpTools()` merges every server's tool set into one record with `Object.assign`, so the tool the model called is not tied to the server that supplied it. The print needs that tie back.

`McpState` gains `toolOwners: Record<toolName, serverName>`, and `setClientsAndToolSets` fills it as it stores `toolSets` — one loop over the same record that is being merged. Owner and tool are then written together, in one place, from one input, so they cannot drift; `presentToolCall` prints `toolOwners[toolCall.toolName] ?? "unknown-mcp"` and does no work of its own.

Rejected: `presentToolCall` scanning `state.mcp.toolSets` for the owning server on each print. It re-derives an answer the merge already had, and to get the same owner it must reproduce the merge's order rule — the same knowledge in two places, free to disagree after one edit.

Rejected: stamping the server name onto each tool object during the merge. The tool objects are the MCP client's, so writing harness state into them puts a field on a foreign object that any later serialisation of a tool would pick up, and the model's view of a tool is meant to be exactly `description` and `inputSchema`.

## When there is no owner

The map is keyed by tool name, so it answers nothing for a name it does not contain: a call the model invented, or a tool whose server vanished on `/reload` between the call and its print. Those print `[unknown-mcp]`.

Rejected: falling back to `[mcp]`. It would re-use the label this change retires, so the old string would survive meaning something narrower and undocumented — a tool the harness could not attribute — and a starred line would look like an ordinary server call. `[unknown-mcp]` states the fact: something MCP-shaped ran and the harness does not know from where.

## Tool names are global

Why a lookup is needed at all: the merge in `getMcpTools()` is a flat `Object.assign`, so what the model sees is one tool list with bare names. Two servers that both supply `search` produce one visible `search`, and nothing in the current design records that the loser existed — see [tool names that two MCP servers both supply](../mcp-tool-name-collisions/spec.md). `toolOwners` makes the winner nameable, which is all this spec needs; making the loser visible is that spec's problem.

## Out of scope

- Namespacing tool names per server (`context7_search`) so nothing collides. The model-visible tool list stays exactly as it is; this change only reads the server that the list already loses.
- Warning when two servers supply the same tool name. Left to the collisions spec.
- The `[${model}] ${prompt}` prefix of `launch_subagent`, and any other tool's `presentCall`.
- `serverInfo.name` and `serverInfo.version` outside `/mcp`.

## Tickets

- **01** Print the MCP server's name in a tool call — `McpState.toolOwners`, the `presentToolCall` lookup, `[unknown-mcp]` fallback, test updates. No blockers.
