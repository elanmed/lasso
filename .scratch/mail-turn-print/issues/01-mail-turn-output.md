# Print a mail-triggered Turn without the Input and Output fences

Type: task
Status: resolved

## Goal

A **Turn** that an idle **Session** starts because **Mail** arrived prints the mail note, then the **Agent**'s answer under one blue `Mail turn:` label. It prints no `── Input ──` fence and no `── Output ──` fence.

## Behavior

- `printPromptFence()` in `src/printing.ts` prints the yellow `── Input ──` fence and sets `canErasePromptFence` on terminal state. It replaces the `fencePrint("Input", { color: "yellow" })` call in `resolveReadlineQuestion`.
- `erasePromptFence()` in `src/printing.ts` reads and clears `canErasePromptFence`. It writes `\x1b[1A\x1b[0J` twice, removing the fence line and the empty prompt line below it, and no-ops when the flag is unset or `processDeps.stdout.isTTY()` is false. `NO_COLOR` does not suppress it, because it is layout rather than color.
- The erase runs in `resolveReadlineAnswerOrMail` immediately after `cancelPendingQuestionForMail()`, the instant readline writes `\r\n` for the aborted prompt, so the cursor sits on the line below the empty prompt line.
- The flag is also cleared when a question resolves with an answer, so a later wake can never erase a fence the prompt already consumed.
- `printMailTurn(text)` in `src/printing.ts` prints `print.info("Mail turn:")` — blue, no glyph, on its own line — and then `executeBat(text)`; it writes nothing for an empty answer.
- `runInteractive` in `src/index.ts` calls `printMailTurn(text)` instead of the `printNewline()` / `fencePrint("Output", …)` / `executeBat` / `printNewline()` block when the next input is a wake, and prints nothing when the answer is `null` or `""`.
- Spacing: the blank line printed before the fence survives the erase, no blank line separates the grey mail block from `Mail turn:`, and the turn still ends with a blank line.
- Unchanged: mail staged mid-turn at a step boundary, `You sent Mail to N sessions` from `send_mail`, headless and `listen` mode, and every non-wake turn.

## Acceptance criteria

- A wake turn writes the erase sequence, then the mail header and grey block, then `Mail turn:`, then the bat-rendered answer, and writes neither `── Input ──` nor `── Output ──`.
- A typed input turn writes the yellow `── Input ──` fence, writes no erase sequence, and still prints `── Output ──`.
- `erasePromptFence()` writes nothing when the flag is unset.
- `erasePromptFence()` writes nothing when `isTTY()` is false and clears the flag anyway.
- `erasePromptFence()` clears the flag after erasing, so a second call writes nothing.
- `printPromptFence()` writes `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n` and sets the flag.
- `printMailTurn("text\n")` writes `${BLUE}Mail turn:${RESET}\n` followed by the bat output.
- A wake turn whose answer is `null` or `""` writes no `Mail turn:` label.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts` — `printPromptFence`, `erasePromptFence`, `printMailTurn`
- `src/state.ts` — the terminal flag behind the fence/erase pair
- `src/app.ts` — `printPromptFence` at the question, `erasePromptFence` after the mail cancel, flag cleared when a question resolves
- `src/index.ts` — the wake branch calls `printMailTurn`
- `src/printing.test.ts`, `src/app.test.ts` — coverage for the above

## Comments

Grilling, 2026-12-03. Decisions, settled in order:

- **Problem**: a mail-triggered turn shows the fence pair of a turn the user never typed into, so the mail note is boxed in by headers that describe input that does not exist.
- **Input fence**: it is already on screen before mail can win the race, and readline echoes the typed line live, so the fence cannot be deferred until the answer arrives. It gets erased instead, accepting that nothing else may print between the fence and the abort.
- **Erase mechanics**: `\x1b[1A\x1b[0J` twice, because Node's readline ends an aborted prompt with `\r\n` and leaves the cursor one line below the empty prompt.
- **Pairing**: a terminal state flag, set by the fence printer and read-and-cleared by the eraser, so an erase cannot fire without a fence and the relationship lives in one file.
- **TTY gate**: `isTTY()`, not `shouldDisableColor()`, because a redirected log should get neither the escapes nor a corrupted line.
- **Placement**: the erase sits at the cancel site, where the abort makes it valid, rather than in the wake branch of the loop.
- **Output**: a blue `Mail turn:` label on its own line, then the answer bat-rendered in normal colors, so the markdown rendering survives and the label stays blue.
- **Wording**: `Mail turn:` over `Mail output`, `Mail reply` (reads as the letter you sent back, which prints separately), `Mail answer`, and `Answer` (drops the mail context the label exists to give). No ⚑ glyph, because the mail print three lines above already carries it.
- **Empty answers**: `null` and `""` both skip the label, since a label promising an answer that is not there is worse than silence.
- **Scope**: mid-turn mail, `You sent Mail`, headless, `listen`, and non-wake turns are untouched.

Rejected along the way: leaving the Input fence and fixing only the output; erasing unconditionally at the wake site; erasing on a call-site line count; gating the erase on `shouldDisableColor()`; an inline `Mail output: <answer>` like `Transcribed:` (it loses bat markdown); prefixing the label into the markdown source (it loses the blue label).

Implementation, 2026-12-03. `printPromptFence` reuses a `buildFenceLine` helper extracted from `createFencePrint`, so the `Input` header is built by the same code as every other fence. `canErasePromptFence` is cleared when a question resolves with an answer, and the erase runs straight after `cancelPendingQuestionForMail`, where Node has already written the `\r\n` that ends the prompt line. Verified that Node writes that newline synchronously inside `abort()`, so the erase cannot race it.

`runInteractive`'s wake branch is loop glue and stays untested, as the rest of that loop is; everything it calls is covered in `printing.test.ts`, and `app.test.ts` asserts the erase on the wake path and its absence when the user answers.

Added a `Mail turn` entry to `GLOSSARY.md`; `README.md` line counts re-read from `cloc`.
