# An idle ding is armed at turn end

lasso gave no sign that a **Turn** had ended while the user was looking elsewhere — away from the terminal, or waiting on a **Mail turn** the session started on its own. The **Session** now sounds an **Idle ding**, and the whole design is what cancels it: a pending ding is armed when a **Turn** ends and cancelled by the next **Turn** starting, by any keypress at the prompt, by a pager view opening, by a shell command running, or by the editor opening. So a burst of turns — a mail turn that wakes and is followed by another within seconds — makes one sound after the last of them, and a ding that reaches the user is one that arrived while nobody was touching the terminal.

The ding means "the session is idle", so the window is a grace delay rather than a check. A turn end arms a single pending ding on a timer, `dingDelay` (default `3000`), and nothing about the delay asks the world whether the session is idle when it elapses; the cancellation is what keeps the sound honest. A follow-up mail turn wakes on a one-second poll (`inbox.ts`), so three seconds clears that lag twice over and still reads as "just now". A turn that never ends — steered, or mail arriving for minutes — never dings, and that is right: the session was never idle.

Typing, paging, running a `!` shell command and opening the editor say what a turn start says: a human is here, so no chime is needed. Every key is caught at the single funnel that already sees them, the `stdin.on("keypress")` listener in `initKeypress`, ahead of the keymap loop, and a cancel with nothing pending is a no-op. The pager cancels outright rather than deferring a re-arm to its exit, which costs the feature the case where an answer is long enough to page: that answer never dings, because the user is reading it. Deferring would carry the still-armed state back out of the pager to sound for someone who had just finished reading. There is no terminal-focus detection anywhere in lasso and none is added — terminals report focus unreliably, and an unfocused-window test would only paper over the cases the cancellation rules already cover.

Only the interactive loop wires it. `src/ding.ts` holds the pending timer and the two calls, and `runInteractive` in `index.ts` is the only caller: cancel immediately before `runTurn`, arm immediately after it returns, so the `continue`s for empty input, a missing config or a `type: "none"` slash command — which are not turns — cancel nothing, and `headless.ts`'s listen loop, subagents and every other session that is nobody's terminal never arm a ding at all. The timer is `unref`ed, matching the mail poller's idle clock, so a pending ding cannot hold a process open, and the arm sits straight after the turn rather than after printing, so the timing does not drift with how long the answer took to render.

The sound is the terminal bell by default: `dingCommand` is `null`, which writes BEL to stdout, makes a noise on a clean machine, and asks lasso to guess nothing about a distro's sound files. Set it to a non-empty string and that command is spawned through `execaDeps.execa` instead — `afplay …/Glass.aiff` on macOS, whatever the user prefers elsewhere. `dingOnIdle` (default `false`) is the switch, separate from the command, so "off" is not a magic empty string. Both new config keys reject the nonsense that would otherwise fail per turn: `dingDelay` is a non-negative integer, `dingCommand` is non-empty when it is a string.

A `dingCommand` that fails — a typo'd path, a missing `afplay`, a nonzero exit — prints its error, unlike every other swallowed rejection in the codebase. The exception is deliberate: the rejection surfaces at an idle prompt, the person who configured the command is the one person who benefits from seeing it, and the cost is one line per turn on a machine where the bell is already silent. It is also the only way a broken configuration stops being invisible.

## Considered Options

- **An immediate ding on every turn end** — no timer, no cancellation state. Rejected: it chimes at a session whose mail turn was followed by another a second later, and it chimes at the user who interrupted the turn themselves.
- **A check after the delay instead of a cancellation** — sleep, then ask whether the session is idle. Rejected: it dings once per turn of a burst, and the question "am I idle?" is already answered by the event that will be cancelled; a check reintroduces the guessing the events remove.
- **Focus detection** — ding only when the terminal is unfocused. Rejected: unreliable across terminals and multiplexers, and it needs a terminfo round trip and a surprise it cannot undo when it guesses wrong.
- **Failing silently when `dingCommand` fails** — keeps the transcript clean. Rejected: the failing case is a configuration mistake only the user can fix and only the user is present to read.
- **A per-platform default command** — a real sound without configuration. Rejected: it guesses at sound files that differ by distro, and silence on a machine missing them is a worse first run than a bell.
- **Arming where the loop goes back to waiting, after the pager exits** — the ding would only ever sound mid-idle. Rejected: it needs a "was that a turn?" flag that the arm-after-`runTurn` placement exists to avoid, and a chime three seconds after someone closes the answer is noise.
- **A `ding` key that also disables the command** — one nickname. Rejected: it makes the off state a value of the thing it overrides, and the two keys answer different questions.

## Consequences

A long answer that opens the Output pager never dings, and a ding armed just before the pager opens is cancelled by it; a **Mail turn**, which prints without a pager, always dings unless a keypress beats it to the timer.

A turn end that is followed by printing a long answer can still fire while the answer is being written, since the arm is placed after the turn rather than after the print: BEL mid-scroll is a control character a terminal either beeps on or ignores, and it is accepted rather than plumbed around.

The ding is opt-in: `dingOnIdle` defaults to `false`, so a session that never sets the key stays silent, and nobody hears a chime they did not ask for.

`dingOnIdle`, `dingCommand` and `dingDelay` are `ConfigSchema` keys, so `--dingOnIdle`, `--dingCommand` and `--dingDelay` exist without being written, argv being a config layer like any other.
