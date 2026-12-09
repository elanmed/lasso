# `generateSessionId()` and its draw seam

Type: task
Status: resolved
Blocked by: 01

## Goal

A session id is three distinct words joined by dashes, drawn uniformly from the wordlist through a `randomDeps` seam that tests can mock.

## Behavior

- `src/deps.ts`: gains `randomDeps` beside `fsDeps`, `processDeps` and `childProcessDeps`, holding `sessionId(): string` (default: the real three-word draw) and `randomIndex(length: number): number` (default: `crypto.randomInt(0, length)`).
- `src/utils.ts`: `generateSessionId()` draws three words, redrawing any word already in the id, and joins them with `-`. It draws through `randomDeps.randomIndex(wordlist.length)` and imports the list from `src/wordlist.ts`.
- A modulus over `crypto.randomBytes` is rejected: it weights the low end of the list and costs entropy the thirty-bit budget cannot spare.
- `src/utils.test.ts`: mocks `randomDeps.randomIndex` and asserts the joined id literally — three draws of `[0, 1, 2]` yield the first, second and third words joined by dashes; `[0, 0, 1]` redraws rather than repeating, yielding the first, third and second distinct entries; every call asks for an index in `[0, wordlist.length)`; the result matches `^[a-z]{3,9}(-[a-z]{3,9}){2}$`.

## Acceptance criteria

- Every id has three words, all distinct, separated by `-`.
- No word repeats inside one id, including under a mock that repeats an index.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/deps.ts` — `randomDeps`
- `src/utils.ts` — `generateSessionId`
- `src/utils.test.ts`

## Comments

2026-12-08 — Implemented, with one deviation from the plan. The draw moved to `src/sessionId.ts` as `drawSessionId(randomIndex)` rather than into `utils.ts`: `utils.ts` imports `deps.ts`, and `deps.ts` needs the default `sessionId()` implementation, so a generator in `utils.ts` would close an import cycle. `sessionId.ts` imports only `wordlist.ts` and takes the draw as an argument. `deps.ts` gains `randomDeps` with `randomIndex` (`crypto.randomInt`) and `sessionId` (`drawSessionId(randomDeps.randomIndex)`, looked up at call time so a mocked index reaches it), and every caller uses `randomDeps.sessionId()`. `src/sessionId.test.ts` covers the literal joined id, the redraw of a repeated word, the index range asked for, and the shape.

Follow-up: the `word === undefined` branch is `assertAtBuildtime` rather than a throw, since an index outside the list is a programming error and not a state a user can reach. Keeping that out of `utils.ts` meant `assertAtBuildtime` and `assertAtRuntime` moved to a leaf `src/asserts.ts` — `sessionId.ts` importing `utils.ts` would have closed the cycle `utils → deps → sessionId → utils` that `import-x/no-cycle` rejects — and the nine modules that imported them re-import from the new file.

Code review: `randomDeps.randomIndex` is gone. It existed so a test could mock the index, and no test did — `drawSessionId` takes its draw as an argument, which is the better seam because it needs no global patching. `randomDeps` is now one function, `sessionId: () => drawSessionId((length) => crypto.randomInt(0, length))`, and `deps.ts` no longer depends on the wordlist.
