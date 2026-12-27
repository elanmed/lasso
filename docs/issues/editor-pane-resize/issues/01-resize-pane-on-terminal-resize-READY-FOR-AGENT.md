# 01: A terminal resize resizes the editor pane

**What to build:** The `stdout` `"resize"` event also issues `resize-pane -t <editorPaneId> -y <editorPaneHeight>` when the run is interactive, `editorPaneHeight` is set, an **Editor pane** is held and no editor is open in it; one call per event, no debounce, and a failing resize is swallowed while keeping the pane id. Nothing is split and nothing is printed.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A terminal resize with a held pane and no editor open issues `resize-pane -t <pane id> -y <configured height>`
- [ ] A resize while an editor is open in the pane issues no tmux call
- [ ] A resize with no pane held issues no tmux call and does not split one
- [ ] A resize with `editorPaneHeight: null` or headless issues no tmux call
- [ ] A failing `resize-pane` prints nothing and keeps the pane id
- [ ] The prompt redraw that already listens for the resize still happens
