# `generateSessionId()` and its draw seam

Type: task
Status: ready-for-agent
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
