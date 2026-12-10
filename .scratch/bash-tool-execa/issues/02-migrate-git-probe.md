# Migrate the git probe

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

`utils.ts` asks git whether it is inside a work tree through `execa`, on the shared double, so the smallest call site proves the seam before anything else moves.

## Behavior

- `src/utils.ts:377-379` replaces `childProcessDeps.exec("git rev-parse --is-inside-work-tree")` with `execa("git", ["rev-parse", "--is-inside-work-tree"], { stripFinalNewline: false })`.
- The guard keeps its meaning: a rejected call, or `stdout.trim() !== "true"`, falls back to `fsDeps.glob`, otherwise `fsDeps.gitLsFiles`. `gitLsFiles` itself stays on `execFile` until ticket 13.
- `src/utils.test.ts` moves from `mockExecCalls` to `mockExecaCalls` at `:760`, `:769` and `:778`, and gains an assertion on the recorded command, so the probe is pinned to `git rev-parse --is-inside-work-tree`.

## Acceptance criteria

- `stdout: "true\n"` still selects `gitLsFiles`; `"false\n"` and a rejection still fall back to `glob`.
- The recorded command is `git rev-parse --is-inside-work-tree`, with no shell option.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/utils.ts`
- `src/utils.test.ts`
