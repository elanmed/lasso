# Reload covers the rest of startup

`/reload` re-runs the parts of startup that read config: the three config layers, MCP clients and tools, AGENTS.md context, skills, custom slash commands, the saved-session list and the usage-limit window. Two things startup does it does not: probing `bat` and establishing the tmux editor pane. Both read config, so after a reload both are stale — and the `bat` warning is worse than stale, because `resetConfigMessages` wipes it at the top of `reload()` and nothing puts it back. These two tickets close the gap so that reload means startup, again.

## Decisions

- **Both fixes go through `initStateRepeatable`** — reload is already the one path that re-runs startup, so it keeps owning the list rather than the config layer growing side effects.
- **`bat` is re-probed, not assumed** — reload runs `initBatAvailable` again, so a `bat` installed mid-session is picked up, a `bat` that vanished is noticed, and the warning returns while it is missing.
- **The pane is reconciled, not rebuilt** — an existing pane is resized with `resize-pane -t <id> -y <height>`, a missing one is split the way startup splits it, and `editorPaneHeight: null` closes it with the existing `closeEditorPane`. The height is not remembered in state, so every reload of a live pane issues one `resize-pane`; that keeps the pane's real geometry tmux's business.
- **No new reload diff sections** — `editorPaneHeight` already shows up in the applied-config diff, and `batAvailable` is a probe result rather than config, so it has no diff to show.
- **Housekeeping stays startup-only** — `purgeExpiredMail`, `deleteExpiredWebpageFiles` and the temp-file paths have nothing worth re-reading.

## Tickets

- `01` — re-probe `bat` on reload. No blockers.
- `02` — apply a changed `editorPaneHeight` to the tmux editor pane on reload. No blockers.
