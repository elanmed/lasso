# What `/reload` diffs

**Status:** resolved

`/reload` re-runs `initStateRepeatable()` and shows the session what changed. The diff answers one question — *what does the model see differently now* — and every slice in it is a model-visible input that `initStateRepeatable()` re-derives. That is the whole scope rule: a slice earns its place by being both reloadable and model-visible.

The current list is missing the MCP servers and their tools, which reload genuinely rebuilds. This spec adds them and leaves the rest of the machinery alone.

## The slices

Seven, in this order:

- `global` — the global config file's raw text.
- `local` — the local config file's raw text.
- `applied` — the resolved config as JSON, after defaults and merging.
- `mcp` — the connected MCP servers and the tools each one supplies.
- `context` — the assembled agent context files.
- `skills` — the available skills.
- `commands` — the custom slash commands.

`global`, `local`, `applied` and `mcp` are the config group: what the config resolved to. `context`, `skills` and `commands` are the prompt group: text the model is handed. `mcp` sits at the end of the config group rather than after `commands`, because a server list reaches the model the same way skills and commands do, and putting it inside the prompt group would split the config story across the pager.

The raw `global` and `local` slices stay alongside `applied` even though all three move together: only the raw text shows a comment or key-order edit, and only `applied` shows what a default or merge actually produced.

## The `mcp` slice

One `mcp` slice, not two. A separate `tools` slice would be a re-serialisation of the same field: `getBaseAgentTools()` is the builtin tools spread over the MCP tool sets, and reload can only move the second half — the builtin set changes with `isReadOnly`, which reload never flips. A tool appearing and its server changing are one edit to `config.mcps`, so reporting them as two sections would make the reader diff twice to answer once.

Servers are keyed by their config name, which is also their heading. The name and version a server reports at handshake are left out for the same reason `title` is: an upgrade that changes nothing the model reads would still rewrite the page.

A server that connects but whose tool import fails keeps its heading and shows no tools, because it is a server the model knows about that supplies nothing. A server that fails to start is absent from the slice, because it is absent from the state. Its reason is not in the diff (see [Failures stay out of the pager](#failures-stay-out-of-the-pager)).

Each tool is projected to the fields the model actually receives:

- `description`
- `inputSchema`

Nothing else. `execute` is a function and never survives `JSON.stringify` anyway; `title`, `annotations` and `outputSchema` do not change what the model is told, and servers drift `title` for display reasons, so paging those would be noise. The slice is a statement about model-visible behaviour, and it stays one.

## Rendering

Structured slices render as one fenced block per entry, sorted by name, so a single changed entry is a single localised hunk.

The alternative — `stringify(value, { space: 0 })` — puts a whole schema on one line, so one reworded description rewrites that line and the diff claims everything changed. Pretty-printing the whole object at `space: 2` fixes the reflow but produces roughly forty lines per tool, which buries a one-tool edit under the other servers' schemas.

So: servers sorted by name, each as its own block, tools sorted by name inside it, each as its own block. One helper produces that shape from a record, so a future structured slice uses it rather than inventing a format.

Text slices are already line-oriented and need nothing.

## Failures stay out of the pager

When a server fails to start, `initMcpState` appends a `configWarningMessage` and drops it. The diff shows the server vanishing; the reason prints on the prompt screen through `printMissingConfigWarnings()` after the pager closes.

No `warnings` slice. A pager replaces the screen, so a reader who closes it has lost the reason, and the prompt line is where the reader has to act on it anyway. Filtering to the warnings this reload appended (`resetConfigMessages()` runs at the top of `reload`) would put cause and effect in one view, but it would still be cause and effect in a view the reader has to leave to fix anything.

Warnings do not suppress the pointer the other way either: the pager opens with no commentary, and if it did not open, `No diff from reload` still prints and the warnings still print under it.

## Nothing changed

`No diff from reload` stays exactly as it is. Naming the seven slices checked, or marking each changed/unchanged, would cost a terminal line that mostly repeats this document, and the absence of a pager is already the signal.

## Out of scope

Things `/reload` touches that are not in the diff, and should not be:

- `batAvailable` — probed once at startup, not by `initStateRepeatable()`, and it is about rendering, not the model.
- Temp file paths for the editor, recorder and pager.
- Expired session files, expired web pages and expired mail — cleanup, not inputs.
- The session file and the conversation.
- Prompt prose that cannot vary by reload: core principles, the mail and web-search sections, the bash snippets.

This is a diff of configuration and prompt content. If a slice is not something a user can edit in a config file, a skill, a command file or an MCP server, it does not belong here.
