# 01: Editor-opening keymaps work during Initializing

**What to build:** pressing the `edit` keymap — ctrl+g by default, or whatever the user rebound it to — while the spinner runs opens the editor and queues the saved draft for the first turn, exactly as it does at the prompt. Keys bound to commands that are not editor-opening (`history`, `editpage`, `mail`, `new`, custom slash commands) do nothing in that window instead of paging or typing into a prompt that does not exist yet. Printable keys, ctrl+c and ctrl+d keep their current behavior, and every keymap behaves as it does today once Initializing is over. The keymap dispatch becomes one ordered path so the window cannot skip bindings again, with editor-opening declared as descriptor metadata rather than a hardcoded name list. Ships with the `CHANGELOG.md` bullet, the README init-time input bullet widened to cover keymaps, and the **Initializing** glossary entry rewritten.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Ctrl+g during Initializing spawns the editor and queues the saved content for the first turn.
- [ ] A rebound `edit` key opens the editor during Initializing; the default binding is not required.
- [ ] `history`, `editpage`, `mail` and `new` keymaps, and keymaps bound to custom slash commands, do nothing during Initializing.
- [ ] An unbound ctrl-combo does nothing during Initializing.
- [ ] A printable key during Initializing still opens the editor, and ctrl+c / ctrl+d still leave the process.
- [ ] Saving an empty editor during Initializing queues nothing and restores the spinner.
- [ ] Every keymap, the printable-key fallback while a response streams, and the loading-state line clearing behave as before when not Initializing.
- [ ] `CHANGELOG.md`, the README init-time input bullet and the `GLOSSARY.md` **Initializing** entry describe keymaps opening the editor.
