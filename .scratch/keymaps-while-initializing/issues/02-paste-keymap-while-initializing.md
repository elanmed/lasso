# 02: `paste` opens the editor with the clipboard during Initializing

**What to build:** with `paste` bound, pressing it during Initializing opens the editor with the clipboard content appended, so a long block of text can be drafted and queued before the first prompt without pressing the key a second time afterwards. The command declares itself editor-opening through the same descriptor metadata ticket 01 introduces, so this is metadata plus a test, not a second dispatch path.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A bound `paste` key during Initializing spawns the editor with the clipboard suffix included in its content.
- [ ] Saving the editor queues the clipboard content as the first message like any other draft.
- [ ] `paste` behaves as it does today when not Initializing.
