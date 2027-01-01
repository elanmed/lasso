# One module owns the terminal handoff

Handing the terminal to the user's own program — the **Editor**, a pager, a `!` shell command, a **Transcription** recording — is written three times. `wrapToOpenNonBlockingProcess` (`src/printing.ts:530`) stops the loading state, closes the stdin gate, pauses stdin, reopens the gate a tick later, flushes the stdout buffered during the call and restarts the loading state. `runUserInput` (`src/app.ts:784`) repeats the close-gate and pause by hand, with none of the other five steps. The recorder (`src/commands.ts:436`) passes `closeStdinGate: false` and a comment to opt out of one step.

So the facts about a handoff — which keys are dropped, what output is held back, which spinner is running, when reading resumes — live in four modules at once. `state.terminal` carries `isStdinGateClosed`, `isNonBlockingProcessOngoing` and `bufferedStdoutWhileEditorOpen`; `printing.ts` reads one of them to decide whether to buffer a line, another to decide whether a spinner may start; `commands.ts` exports `mutedStdout` and `shouldMuteStdout` reading two unrelated flags; the gated stdin adapter (`src/app.ts:471`) and the keypress handler (`src/commands.ts:2337`) each ask a different pair of questions before accepting a key. A new handoff path has to know all of it, and a change to one invariant lands in four places.

## Solution

One module, `src/handoff.ts`, owns the loan of the terminal. Its interface is short:

- `handOffTerminal(cb, stdinGate)` lends the terminal to `cb` and returns its result — `"close"` shuts the stdin gate for the call, `"keep-open"` leaves it (the recorder's prompt needs Enter);
- `isTerminalLoaned()` — is a handoff in progress;
- `isStdinGated()` — are keys being dropped;
- `mutedStdout` — the write stream readline echoes through, muted while lasso may not write;
- `startLoadingState()` / `stopLoadingState()` — the spinner, which is off for exactly the window in which the terminal is not lasso's.

The gate flag, the loan flag, the buffered stdout and the loading-state timeout and frame counter stay in `state.terminal` as data, and the module is the only code that reads or writes them. The editor, the pager, the recorder and the shell command each make one `handOffTerminal` call; `printing.ts`'s line printer, the gated stdin adapter and the keypress handler ask the module instead of reading terminal flags.

## Decisions

- **One section, required argument.** `handOffTerminal(cb, stdinGate)` takes `"close"` or `"keep-open"` as a required argument, so the recorder's exception is visible at the call site rather than hidden behind a default.
- **The flags stay in `state.terminal`, behind the module.** Globals live in `state.ts`; `isNonBlockingProcessOngoing` becomes `isTerminalLoaned` and `bufferedStdoutWhileEditorOpen` becomes `bufferedStdout`, alongside `isStdinGateClosed` and the loading-state timeout and frame counter. The module owns the actions that write them, and no module reads a terminal flag directly — the handoff module is the only thing that knows a handoff is in flight.
- **The mute rule belongs with the gate.** `mutedStdout` and `shouldMuteStdout` move from `commands.ts`, where they read `loadingStateTimeout` and the loan flag directly. Same question — may lasso write now — same module.
- **The loading state moves in with them.** The spinner is stopped by a handoff, paused by every printed line and started by a turn, so its timeout and frame counter live in `state.terminal` behind the module's `startLoadingState` / `stopLoadingState`; `turn.ts`, `app.ts`, `commands.ts` and `printing.ts` call those instead of touching the fields. `startInitializingLoadingState` / `finishInitializingLoadingState` stay in `printing.ts`: their label and duration formatting are printing.
- **Output printed during a handoff is the module's to hold.** The line printer hands its line to the module, which writes it or holds it for the flush at the end of the call.
- **The tick is preserved.** Keys typed while stdin was paused arrive when it resumes, so the gate stays shut one tick past `stdin.resume()`; the rule moves as it is, with the gate.
- **Headless is unchanged.** A handoff never pauses a stdin that is not a TTY (`processDeps.stdin` already ignores that) and the spinner stays off under `isHeadless`.
- **`getUnicodeChar` takes its flag from the caller.** The spinner's label needs the ascii-safe ellipsis, and the module must not import `printing.ts` — `printing.ts` imports the module. So `getUnicodeChar(char, asciiOnly)` moves to `utils.ts` and its call sites pass `getState().config.asciiOnly`, which is the shape the repo already asks for: no function reads state a caller could have supplied.
- **No new config keys and no new output.** Every printed line, dropped keystroke and stdin pause happens exactly as it does today; the change moves where those decisions are made.
- **`src/handoff.ts` is a new file** because no existing module is close: `printing.ts` is output formatting, `state.ts` holds data and no invariants, `deps.ts` is the process boundary. It imports `state.ts`, `utils.ts` and `deps.ts` only, so the import graph stays acyclic.

## Testing Decisions

The module gets its own suite (`src/handoff.test.ts`) that drives the handoff through `handOffTerminal` and asserts the observable steps: whether the gate is shut inside the callback, whether stdin was paused and resumed, that the spinner was stopped and restarted, that a line printed inside the callback arrives after it returns, and that keys are still dropped for the tick after resume. `processDeps.stdin` and `processDeps.stdout` are the existing mocks.

The four call sites keep their own suites — the editor, the pager, the recorder and the `!` shell — asserting what the user sees; they no longer assert on terminal flags, because there are none to reach for. The keypress and gated-stdin suites assert that a key is dropped while a handoff is live, through the module.

Prior art: the `wrapToOpenNonBlockingProcess` suite in the printing tests (the gate, the pause/resume calls, the tick) and the `!` shell suite in the app tests.

## Out of Scope

- Changing which keys are dropped, when stdin resumes, or what output is buffered.
- The **Editor pane** and its tmux calls — a different seam, ADR 0022.
- The spinner's frames, duration or labels.
- Headless output, ADR 0003.
- Any change to the recorder's prompt.

## Further Notes

The **Terminal handoff** term is added to `GLOSSARY.md`: the concept had no name, which is how three implementations of it went unnoticed. No ADR is needed — no external decision is being recorded, and each step of the change is reversible on its own.
