# Edit on type

A printable keypress opens the editor while lasso initializes and while the agent streams; at the prompt, readline takes it. `editOnType` makes the prompt behave like those two states, so every message is drafted in the editor.

Settled by grilling. These are the decisions the tickets below implement.

## Decisions

- **Flag** — `editOnType`, a boolean, default `false`, in either settings file and as `--editOnType true` through the auto-derived CLI flag; `/reload` reapplies it like every other setting.
- **Scope** — the message prompt, plus the two states that already open the editor (initializing, streaming). Every other readline question keeps readline: the exit confirmation, `/record`'s enter-to-stop, clear-or-continue, and the wrapper's press-enter-to-continue. A keypress while a child process owns the terminal is still ignored.
- **Screen** — unchanged. `-- Input --` and `promptPrefix` still print at the prompt, and a returned draft still echoes in their place as its first line, `…` when longer, truncated against the prefix's width.
- **The question** — still asked, and Enter on the empty line still prints `Empty input`.
- **The seed** — the keypress that opens the editor contributes its character to the draft, exactly as initializing does today.
- **Keymaps win** — a keymap match is resolved before the mode is consulted, so ctrl-g is still `edit` and a keymap-bound slash command still types into the readline line.
- **Paste** — `paste-start` opens the editor through the same path the `paste` command uses, `includeClipboardSuffix` and all, so the draft is the clipboard plus its suffix. The pasted bytes themselves never reach readline: the characters that follow `paste-start` arrive while the non-blocking guard is already set, and the stdin gate discards them before readline sees them.
- **Draft parsing, both modes** — a draft that starts with `!` runs the user's shell and is not sent to the model, matching the readline path; this fixes initializing too. A single-line draft starting with `!` is the shell form; a multi-line draft that merely starts with one stays a message, because readline can never produce a newline and the guard has to live somewhere.
- **Unknown `/…` in a draft** — sent as a message rather than paged as an invalid command. The editor path keeps asking about known commands only, since multi-line drafts are full of paths.
- **Blocker** — the stdin gate from `split-editor-stdin` 01. Without it, a fast keypress burst or the tail of a paste flushes into the next prompt line. That ticket's fence criteria are untouched by this one, because the fence stays.

## Rejected alternatives

- An `inputMode` enum — no third mode in sight, and no other switch in the config is a mode enum.
- Dropping the readline question in this mode — cleaner-looking, but ctrl-c/ctrl-d, the mail-wake race and the draft echo all hang off the pending question.
- Removing the fence and the prompt prefix — considered first, then dropped: with them in place the on-screen transcript reads the same in both modes.
- Seeding the draft with the captured paste bytes instead of the clipboard — truer to what was pasted, but it adds a capture path beside the one `paste` already has.
- Recognising an unknown `/…` draft as a command — a multi-line draft containing paths would page an error instead of sending.
- No ADR: a config flag is cheap to reverse, so it fails the hard-to-reverse test.

## Tickets

- `01` — the flag and the keypress branch that uses it. Blocked by `split-editor-stdin` 01.
- `02` — a paste at the prompt goes through the `paste` path. Blocked by `01`.
- `03` — an editor draft starting with `!` runs the shell, in both modes. No blockers.
