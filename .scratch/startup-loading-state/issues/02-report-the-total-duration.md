# 02: Report the total duration

**What to build:** When initialization finishes, the loading line is erased and a single line is printed in its place carrying how long the whole initialization took — `Initialized in 412.123ms`, coloured by the existing duration thresholds. The same happens around a configuration reload. Sessions with `suppressStartupDurations` set keep the loading line but get no duration line, and headless sessions get neither.

**Blocked by:** 01

**Status:** resolved

- [x] A completed initialization prints one duration line carrying the whole startup duration, with microseconds and whole milliseconds
- [x] The duration is coloured by the existing duration thresholds
- [x] The loading line is erased before the duration line prints, so only the duration line remains
- [x] `suppressStartupDurations` keeps the loading line running and suppresses the duration line entirely
- [x] The reload path prints its own duration line, timed the same way as the first initialization
- [x] A headless session prints no duration line
- [x] Existing startup warnings still print, below the duration line

## Comments

2026-12-02 — Implemented. `finishInitializingLoadingState` stops the line, then prints `Initialized in <duration>` with microseconds, coloured by `getDurationColor`, unless `suppressStartupDurations` is set; headless prints nothing because the colour print is headless-gated. `initState` and `initStateRepeatable` each time their own run.
