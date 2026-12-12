# Keymaps while Initializing

## Problem Statement

While Lasso **Initializes**, only a printable keypress opens the editor. The keymaps bound to editor-opening **Slash commands** — `edit` (ctrl+g by default) and `paste` — are skipped entirely in that window, because the keymap dispatch sits behind the Initializing branch. A user whose first instinct is ctrl+g or their paste binding gets nothing at all, and nothing tells them so: the spinner keeps turning. The same keys work in the prompt and while a response streams, so the window behaves inconsistently with the rest of the process.

## Solution

Editor-opening keymaps work during **Initializing** exactly as they do at the prompt. ctrl+g — or whatever the user rebound `edit` to — opens the editor and queues the saved draft; a bound `paste` opens the editor with the clipboard ready to append. Keys bound to commands that are not editor-opening do nothing in that window, since they page output or type into a prompt that does not exist yet. A printable keypress still opens the editor as it does today, and ctrl+c / ctrl+d still leave the process.

## User Stories

1. As a user who starts typing before the first prompt, I want a printable key to open the editor, so that my first message is not lost while Lasso initializes.
2. As a user habituated to ctrl+g, I want that key to open the editor during Initializing, so that my muscle memory works in the first second of the process too.
3. As a user who rebound `edit` to another key, I want the editor to open on my binding during Initializing, so that my configuration is honored everywhere.
4. As a user pasting a long block of text, I want my `paste` keymap to open the editor with the clipboard appended during Initializing, so that I do not have to press it a second time after the first prompt appears.
5. As a user pressing ctrl+g twice, I want the second press ignored while the editor is open, so that nothing respawns the editor underneath me.
6. As a user pressing a key bound to `history`, `mail`, `editpage` or `new` during Initializing, I want it to do nothing, so that no pager or half-typed prompt state is created before a prompt exists.
7. As a user with a custom slash command bound to a key, I want it inert during Initializing, so that a prompt-only command cannot fire early.
8. As a user saving an editor opened during Initializing, I want the content queued for the first turn, so that the draft survives in the order I would have typed it.
9. As a user queuing several messages with the delimiter line, I want them sent in order starting with the first turn, so that the queue written during init behaves like any other.
10. As a user saving an empty editor during Initializing, I want nothing queued and the spinner back, so that the window does not appear to have hung.
11. As a user whose editor fails to spawn during Initializing, I want the failure printed and the spinner resumed, so that I can retry.
12. As a user pressing an unbound ctrl-combo during Initializing, I want nothing to happen, so that unknown keys cannot start an editor by accident.
13. As a user pressing ctrl+c during Initializing, I want the process to still exit, so that an accidental editor launch is escapable.
14. As a user pressing ctrl+d during Initializing, I want the process to still exit, so that the standard end-of-input key keeps working.
15. As a user reading the README's init-time input bullet, I want it to mention keymaps, so that I know ctrl+g works before the first prompt.
16. As a maintainer, I want one ordered keymap dispatch path, so that init-time and prompt-time bindings cannot drift apart again.

## Implementation Decisions

- The keypress handler's dispatch becomes one ordered path: keymap matching runs ahead of the Initializing fallback rather than behind it, so the init window can no longer silently skip bindings.
- Slash command descriptors that open the editor declare it through metadata sitting beside their keypress handler. `edit` and `paste` carry it; commands without it are skipped while Initializing. This is internal metadata, not configuration — no new setting, no opt-out, no user-visible surface.
- While Initializing, an editor-opening keymap invokes its ordinary handler, so `edit` does not clear the readline line and `paste` includes the clipboard suffix. Every other keymap is skipped. A printable character afterwards opens the editor as before, and the ctrl+d exit and ctrl+c-during-initialization paths keep their precedence.
- Outside Initializing, dispatch order and behavior are unchanged, including the streaming-response printable-key fallback and the loading-state line clearing.
- Editor spawns during Initializing keep going through the existing non-blocking-process wrapper, which stops the spinner, pauses stdin, restarts the spinner whenever Initializing or a stream is still active, and moves keystrokes off the readline line.
- The spinner label stays `(type to queue a message)`: naming a configurable key would need the keymap formatted into a string whose width feeds the line-erase math, and the distinction is not one a user needs mid-init.
- No changes to state, configuration schema, storage or session handling.
- Documentation: a `CHANGELOG.md` `Unreleased` bullet framed as a fix, the README init-time input feature bullet widened from typing to keymaps, and the `GLOSSARY.md` **Initializing** entry rewritten — it currently defines the window solely by the printable keypress opening the editor.

## Testing Decisions

- Tests assert external behavior only: whether an editor was spawned, what content got queued, and which bytes reached stdout — never internal call order or dispatch bookkeeping.
- One seam: the keypress handler, driven by emitted keypress events against a fake readline, with a mocked editor spawn. Prior art is the `startup editor` block of the commands test file, which already asserts queued content, readline writes and spinner frames together in one `deepStrictEqual`.
- Cases to cover: the default ctrl+g during Initializing; a rebound `edit` key; a bound `paste` including the clipboard suffix; `history`, `editpage`, `mail`, `new` and custom slash command keymaps staying inert while Initializing; the same keys still acting normally outside Initializing; an unbound ctrl-combo doing nothing; an empty editor save queuing nothing.
- No app-level test: the initialization wiring around the handler is already covered, and the behavior under test lives entirely in the handler.

## Out of Scope

- Typing inline into a live readline line during Initializing. Rejected: the editor stays the init-time input path.
- Keymaps during a **Reload**. `initStateRepeatable` runs a spinner without marking the process as Initializing, so input there mutes and gets clobbered in the same way — the same disease, but its own ticket.
- Keymaps while a response streams: they already run, and that path is untouched.
- Any change to the spinner label, a configuration toggle, or a mode that restores the old behavior.

## Further Notes

- `paste` has no default binding, so nothing changes for a user who never binds it.
- The descriptor metadata is the only thing that keeps the two editor-opening commands distinguishable from command-typing ones purely from the registry, which is what lets the handler filter without a hardcoded name list.
