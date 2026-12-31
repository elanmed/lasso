# 03: The gate, the mute rule and the buffer live in the handoff module

**What to build:** `mutedStdout` and its mute rule move from `commands.ts` into `src/handoff.ts`, along with the stdin gate flag and the held output. The module exports `isStdinGated()`, and the gated stdin adapter in `app.ts` and the keypress handler in `commands.ts` ask it instead of reading `isStdinGateClosed`. `isStdinGateClosed`, `bufferedStdoutWhileEditorOpen` and their actions leave `state.terminal`.

**Blocked by:** `02` (the module exists and already owns the loan flag and the loading state)

**Status:** ready-for-agent

- [ ] `mutedStdout` is exported by the handoff module and no longer by `commands.ts`
- [ ] Readline output is muted while the spinner runs or a handoff is live, and passes through otherwise
- [ ] The gated stdin adapter drops a chunk while a handoff has the gate shut and passes it otherwise
- [ ] The keypress handler ignores a key while a handoff is live or the gate is shut
- [ ] Output printed during a handoff is held and flushed when it ends, and not before
- [ ] `state.terminal` no longer has `isStdinGateClosed` or `bufferedStdoutWhileEditorOpen`, and no module reads them
- [ ] The prompt still redraws on a terminal resize through the muted stream
