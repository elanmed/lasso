# 03: Keep the line alive across an editor visit

**What to build:** Pressing a printable key during initialization opens the editor (that is what the hint advertises) and the loading line stops. When the editor closes, the line comes back and keeps running until initialization finishes, rather than leaving a blank screen for the rest of startup.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Closing the editor during initialization restores the loading line
- [x] Closing the editor during a turn still restores the turn-time spinner
- [x] Closing the editor when no loading state is wanted starts none

## Comments

2026-12-02 — Implemented as `resumeLoadingState`, which restores the line while `isInitializing` and the turn-time spinner while an API stream is ongoing. A reload is neither, so a reload whose editor is open loses its line until it prints its duration; nothing else depends on it. The first draft keyed the restore on whether a line was showing when the editor opened, which restarted the line for good if initialization finished mid-edit.
