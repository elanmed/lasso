# Open a blank editor pane at startup

Type: task
Status: ready-for-agent

## Goal

An interactive lasso started inside tmux, with `editorPaneHeight` set, has a blank pane of that many rows sitting below its own pane for the whole run, so that a later editor open fills a space that already exists instead of taking one. Nothing else changes yet: the editor still covers the screen.

## Behavior

- `src/schemas.ts` — `EditorPaneHeightSchema = z.number().int().min(1).nullable()`, as an optional `editorPaneHeight` on `ConfigSchema`, required on `DefaultedConfigSchema`, and `null` in `defaultConfig`. `null` means off. No `cli.ts` change: `configFlagDefs` is built from `ConfigSchema.shape`, so `--editorPaneHeight 10` and `--editorPaneHeight null` come free through `parseFlagToken`.
- `src/config.ts` — `editorPaneHeight: layers.getOrDefault("editorPaneHeight")`.
- `src/state.ts` — the terminal slice gains `editorPaneId: string | null`, initialised `null`, with an action to set it and one to clear it.
- A new `src/editorPane.ts` holds every tmux call, so the harness has one place that knows tmux exists: an init function, a close function, and the placeholder command as a module constant. Nothing else in the codebase runs `tmux`.
- Init is called from `runInteractive` in `src/index.ts`, after `initState` resolves and before `startSession`, so the config is known and the split precedes the first prompt. It reads `processDeps.env.get("TMUX")` and `processDeps.env.get("TMUX_PANE")`, returns without calling tmux when the height is `null` or `TMUX` is unset, and otherwise runs `tmux split-window -v -l <height> -d -P -F '#{pane_id}' -t <own pane> <placeholder>` through `execaDeps.execa`, storing the printed pane id.
- The placeholder is `trap '' INT QUIT; exec sleep infinity`, run in the pane as its command, so the pane renders nothing and a `Ctrl-C` sent to it cannot destroy it.
- The pane is then titled with `select-pane -T editor -t <id>`. Focus is never moved: `-d` on the split and no `select-pane` without a title.
- Nothing resizes, re-splits or recreates the pane at any point in the run.
- `src/exit.ts` — before `process.exit(code)`, when an id is stored, best-effort `tmux kill-pane -t <id>` through `tryCatchAsync`, with the error swallowed. A failing kill must not stop the exit.
- `README.md` — a row in the settings table and a line in the example `settings.yaml`, both showing `null` as the default and saying the pane only exists inside tmux.

## Acceptance criteria

- With `editorPaneHeight: 10` inside tmux, the split call is `["split-window", "-v", "-l", "10", "-d", "-P", "-F", "#{pane_id}", "-t", "%3", "trap '' INT QUIT; exec sleep infinity"]` for own pane `%3`, and the printed pane id is stored in state.
- With `editorPaneHeight: null`, with `TMUX` unset, or in any non-interactive mode, `execaDeps.execa` is never called with `tmux`.
- The pane title is set with `["select-pane", "-T", "editor", "-t", "<id>"]`, and no other `select-pane` runs during startup.
- Exiting runs `["kill-pane", "-t", "<id>"]` once; a kill-pane that rejects still reaches `process.exit`.
- With no pane id stored, exiting runs no tmux command.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/schemas.ts`
- `src/schemas.test.ts`
- `src/config.ts`
- `src/config.test.ts`
- `src/state.ts`
- `src/state.test.ts`
- `src/editorPane.ts`
- `src/editorPane.test.ts`
- `src/index.ts`
- `src/exit.ts`
- `src/exit.test.ts`
- `README.md`
