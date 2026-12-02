# 02: Report the total duration

**What to build:** When initialization finishes, the loading line is erased and a single line is printed in its place carrying how long the whole initialization took — `Initialized in 412.123ms`, coloured by the existing duration thresholds. The same happens around a configuration reload. Sessions with `suppressStartupDurations` set keep the loading line but get no duration line, and headless sessions get neither.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A completed initialization prints one duration line carrying the whole startup duration, with microseconds and whole milliseconds
- [ ] The duration is coloured by the existing duration thresholds
- [ ] The loading line is erased before the duration line prints, so only the duration line remains
- [ ] `suppressStartupDurations` keeps the loading line running and suppresses the duration line entirely
- [ ] The reload path prints its own duration line, timed the same way as the first initialization
- [ ] A headless session prints no duration line
- [ ] Existing startup warnings still print, below the duration line
