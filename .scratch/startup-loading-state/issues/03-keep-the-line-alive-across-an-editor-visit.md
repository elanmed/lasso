# 03: Keep the line alive across an editor visit

**What to build:** Pressing a printable key during initialization opens the editor (that is what the hint advertises) and the loading line stops. When the editor closes, the line comes back and keeps running until initialization finishes, rather than leaving a blank screen for the rest of startup.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Closing the editor during initialization restores the loading line
- [ ] Closing the editor during a turn still restores the turn-time spinner
- [ ] Closing the editor when no loading state is wanted starts none
