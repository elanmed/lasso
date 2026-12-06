# Tool names that two MCP servers both supply

Two MCP servers that both expose a tool of the same name produce one tool the model can see, and nothing tells the user which server the missing one belonged to. This spec records the problem and the constraints on a fix. It does not pick a fix, so it carries no tickets.

## The problem

`getMcpTools()` merges every server's tool set into a single record:

```ts
const tools: MCPToolSet = {};
for (const toolSet of Object.values(getState().mcp.toolSets)) {
  Object.assign(tools, toolSet);
}
return tools;
```

A later server's tool silently replaces an earlier server's tool of the same name. The model then calls the one that survived and gets that server's behaviour, with no trace anywhere that the other server's tool was ever offered. `McpState.toolOwners` names the winner, so the printed label is accurate, but the loser is unrecorded — the print has nothing to report.

## Constraints

- Tool names reach the model as bare names, exactly as each server supplies them. There is no per-server namespace today.
- The merge order is `toolSets` insertion order, which is `clients` insertion order, which is the order of `config.mcps`. Config order therefore decides the winner.
- The loser is discarded at merge time and stored nowhere, so no later stage can reconstruct it. Anything that reports a collision has to see both tool sets before they are merged.
- Everything both tool sets hold is visible in `initMcpState` before `setClientsAndToolSets` is called, which is the last point where the collision can be observed at all.
- A colliding tool is not an unattributable one, so the `[unknown-mcp]` label is not the answer: the harness knows exactly which server answered.

## Directions, undecided

- Namespace the model-visible name per server (`context7_search`), so nothing collides. Changes what the model is told and churns prompts, tests and any user who has taught their model the bare name.
- Warn at init, naming both servers and the tool, and keep the merge as it is. Cheapest, and it makes the loss visible without changing behaviour.
- Reject the config, or drop one server. Turns a confusing call into a refusal to start.
- Keep the first server's tool rather than the last, so config order reads as priority. Changes which tool wins, not whether one is lost.

Which of these is right depends on how likely a collision is in practice and whether a namespaced tool name is worse than a shadowed one, neither of which is settled. `[unknown-mcp]` in [the tool-call prefix spec](../mcp-tool-call-prefix/spec.md) covers the case where a name cannot be attributed; this spec is about a name that two servers both claim.
