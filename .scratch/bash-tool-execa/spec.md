# Run every child process through execa

`deps.ts` exposes four spawn seams of our own — `exec`, `execFile`, `spawn`, `spawnSync` — and the thirteen production call sites keep paying for the same edges: signal forwarding, process-group kills, output caps, and error-shape sniffing (`printing.ts` reads `error.code` to tell "the files differ" from a real failure). `execa` owns all of it, so the seams go and the call sites read in one vocabulary: `exitCode`, `signal`, `isTerminated`, `isMaxBuffer`, `cancelSignal`, `killDescendants`, `cleanup`.

Settled by grilling. These are the decisions the tickets below implement.

## Decisions

- **Scope** — all thirteen production call sites, `supervisor.ts` included, so `node:child_process` leaves `src/` entirely.
- **Seam** — `deps.ts` re-exports `execa` and `execaSync` verbatim, and the old four stay beside them until ticket 13. No thin named wrappers: that re-invents the abstraction we are deleting.
- **Tests** — one `fakeExecaSubprocess` factory in `test-helpers.ts` for the subprocess shape (a native promise with `pid`, `kill`, streams and `nodeChildProcess` on it), with `mockExecaCalls` on top of it for the array-based one-shot callers. Tests speak execa's vocabulary; nothing re-mocks `child_process`.
- **bash tool** — `executeBashTool` calls `execa(bashCommand, { shell: "/bin/bash", … })` itself. No wrapper carrying the old signature and no option-builder function.
- **Output capture** — `buffer: true`, `encoding: "buffer"` decoded with `.toString("utf8")` so the 1 MiB cap keeps counting bytes, `stdin: "ignore"`, `killDescendants: true`. execa settles only when the child *and* its streams end, so `echo done; sleep 30 &` hangs until the grandchild lets go; that is accepted as parity with today's `exec` rather than carried on our own drain timer.
- **Failure text** — execa's own message for an ordinary non-zero exit; lasso's existing strings for an abort (`getTimeoutError`) and for the cap. Those two are model-facing behaviour and do not change.
- **Interactive children and the supervisor** — `reject: false`, plus an explicit `result.failed && result.exitCode === undefined` for spawn failures, because today a non-zero exit is silently ignored while a spawn failure prints an error. `nodeChildProcess` is the documented escape hatch for `unref()` and for per-event wiring; the supervisor keeps its ring buffer and its own exit bookkeeping.

## Rules that apply to every ticket

- Pass no options we do not need. execa's defaults stand, `stripFinalNewline` included: where a call site's output therefore differs from today's `exec` (one trailing newline fewer), the ticket says so and the tests expect execa's value.
- One ticket per turn: implement it, get `./agent-pnpm-run.sh ci` green, then commit and push just that ticket's changes before starting the next one, so each lands as its own reviewable commit. Commits for this effort are the standing exception to the "no commits unless told" rule.
- `./agent-pnpm-run.sh cloc` after the last ticket; update the README figures only when a count has moved past its nearest hundred.

## Rejected alternatives

- `buffer: false` plus our own capture — we stay in the buffering business for the sake of one option.
- `buffer: true` plus a drain timer that destroys the streams a second after `exit` — no doc or test says execa resolves rather than rejecting on a destroyed stream, and proving it needs a spike ahead of the migration.
- Keeping `supervisor.ts` on `spawn` — cheaper for the supervisor, but "no `node:child_process` in `src/`" stops being checkable.
- `nano-spawn` (no `killDescendants`), `zx` (heavier), `tree-kill` (a `ps` walk), `foreground-child` (forwards terminal signals, the opposite need), `node-pty` (gives the child a pty, which the bash tool deliberately avoids).

## Tickets

- **01** Add execa and its test double — the dependency, the two `deps.ts` exports, `fakeExecaSubprocess` and `mockExecaCalls`. No blockers.
- **02** Migrate the git probe — `utils.ts`. Blocked by 01.
- **03** Migrate the bat probe — `app.ts`. Blocked by 01.
- **04** Migrate the clipboard paste command — `commands.ts`. Blocked by 01.
- **05** Migrate the delta probe and the diff pipeline — `printing.ts`. Blocked by 01.
- **06** Migrate `spawnBat` to `execaSync` — `printing.ts`. Blocked by 01.
- **07** Run the bash tool through execa — `tools.ts`. Blocked by 01.
- **08** Migrate the user shell — `app.ts`. Blocked by 01, 07.
- **09** Migrate the pager — `commands.ts`. Blocked by 01, 08.
- **10** Migrate the editor — `commands.ts`. Blocked by 01, 08.
- **11** Migrate the record capture — `commands.ts`. Blocked by 01, 08.
- **12** Migrate `run_in_background` — `supervisor.ts`. Blocked by 01, 07.
- **13** Drop `childProcessDeps` — `deps.ts`, `test-helpers.ts`, CHANGELOG, README. Blocked by 02–12.

Eight through eleven hang off 07 rather than only 01, so the `reject: false` and escape-hatch conventions are set once by the bash tool before the four copy them.
