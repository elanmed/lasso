# Fold the two validation clusters into tables, and correct the README counts

Type: task
Status: ready-for-agent
Blocked by: 02

## Goal

The ten validation tests that differ only in the key they break or the message they expect become two tables, and the README's source and test line counts match what `cloc` reports.

## Behavior

- `rejects non-boolean values` becomes one table of four rows over `{ name, config, message }`: `asciiOnly: "yes"`, `suppressStartupDurations`, `suppressToolEditDiffs`, `suppressConfigWarnings`, each expecting `/Invalid input: expected boolean/`.
- `rejects invalid usage limits` becomes one table of six rows: non-string `duration`, `duration` `"10x"`, `duration` without a suffix, non-numeric prefix, negative prefix, non-number `dollarAmount`, each with its expected message inlined as a literal regex.
- Each row still runs the full path: set the global config file, `await initState({ argv: [] })`, filter `getState().content.configErrorMessages` for `Failed to validate`, assert the filtered length is one, and `assert.match` the message.
- Generate one `it` per row, named after the row, matching ticket `01`.
- Leave the seven one-off validations hand-written: `rejects an invalid reasoning`, `rejects an empty messageQueueDelimiter`, `rejects a messageQueueDelimiter with a newline`, `rejects a messageQueueDelimiter with surrounding whitespace`, `drops the rest of a settings file whose messageQueueDelimiter is invalid`, `rejects config with an unknown key`, `rejects an empty variable name`, and the two `rejects usageLimit without …` cases.
- Run `./agent-pnpm-run.sh cloc`. If either figure has moved past its nearest-hundred boundary, update the README line `~11,300 lines of source code, ~27,300 lines of tests`.

## Acceptance criteria

- Two generated tables of four and six rows, replacing ten tests, with declarations still one per case.
- The keep list above is intact.
- `./agent-pnpm-run.sh test-counts` passes, with 109 declared tests in `src/config.test.ts`.
- The README figures match the nearest hundred of the `cloc` output.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/config.test.ts`
- `README.md`
