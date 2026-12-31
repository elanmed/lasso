# 01: One entry per Tool in one table

**What to build:** Each Tool becomes one flat entry in a table keyed by its name, carrying `description`, `inputSchema`, `execute`, `presentCall` and `availableInReadOnly`. `presented(tool({...}), presenter)` nesting and the four spread buckets are replaced by the table, `createSubagentSafeTools` goes, and `getBaseAgentTools`, `getActiveHarnessTools`, `isBuiltinToolName`, `stringifyTools` and `presentToolCall` read it. The name each presenter prints comes from the table key. Nothing the model sees and no printed line changes.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Every built-in Tool is one entry; no entry is assembled from a bucket spread or a `presented` wrapper
- [ ] The read-only view is the entries with `availableInReadOnly`; bash is in it and the background process and subagent Tools are not
- [ ] The key order of `getBaseAgentTools()` and the harness view is unchanged
- [ ] A read-only session is still refused a `create-update-delete` bash call with the same message
- [ ] `presentToolCall` prints the same line for each Tool and still falls back to the raw input for an unknown name
- [ ] `createSubagentSafeTools` no longer exists
- [ ] `stringifyTools()` returns the same string as before
