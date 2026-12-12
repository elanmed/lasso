# Pad the screen so lasso starts at the bottom

Type: task
Status: ready-for-agent

## Goal

On launch the prompt sits on the last row of the terminal, so the transcript grows upward from the bottom instead of filling the window top-down.

## Behavior

- `src/deps.ts:123` — `processDeps.stdout` gains `getRows: (): number | undefined => process.stdout.rows`, beside `getColumns`.
- `src/commands.ts` — a `padScreenToBottom()` beside `initStdin` and `initStdout`. It returns early when `processDeps.stdout.isTTY()` is false or `getRows()` is undefined, and otherwise writes `"\n".repeat(rows)` straight to `processDeps.stdout.write`, never through `colorPrint`, which would route the pad through the muting and buffering path.
- `src/index.ts:21` — `runInteractive` calls it first, before `initStdin()`, `initStdout()` and `initState()`, so the pad precedes the first loading-spinner frame written by `writeLoadingStateFrame`.
- Nothing writes `\x1b[2J`; the screen is not cleared.
- No call on resize, on `SIGCONT`, or from any print path.

## Acceptance criteria

- On a 24-row TTY the pad writes exactly a string of 24 newlines.
- A non-TTY writes nothing.
- A TTY whose `getRows()` returns `undefined` writes nothing.
- `test-helpers.ts` `setupTestContext()` mocks `processDeps.stdout.getRows`, alongside the existing `isTTY` mock, so a test can set the row count without touching the real terminal.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/deps.ts`
- `src/commands.ts`
- `src/commands.test.ts`
- `src/index.ts`
- `src/test-helpers.ts`
