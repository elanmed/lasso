# Docs for session history in SQLite

Type: task
Status: resolved

## Goal

The change is recorded where the repo records storage decisions and user-visible breaks.

## Behavior

- `docs/adr/0015-session-history-lives-in-the-database.md` — the decision, the alternatives walked (a blob per session, a database per session, keeping the file beside the database), why start dates key the history, and what the file path used to give that the rows do not.
- `CHANGELOG.md` — one `Unreleased` bullet naming the break: session history lives in `lasso.db`, and `session-*.json` files from an earlier version are no longer listed or resumed.
- `README.md` — the feature line already says transcripts are persisted per session and `/resume` restores them, so it stays as it is; the line counts move if `./agent-pnpm-run.sh cloc` crosses a nearest-100 boundary.
- `GLOSSARY.md` — unchanged: **Session** already says its **Conversation** and **Transcript** persist.

## Acceptance criteria

- The ADR states the decision, the alternatives and their costs, and the retention rule.
- The changelog bullet names the break for someone upgrading with old files on disk.
- `./agent-pnpm-run.sh cloc` figures match the README line counts.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `docs/adr/0015-session-history-lives-in-the-database.md`
- `CHANGELOG.md`, `README.md`

## Answer

`docs/adr/0015-session-history-lives-in-the-database.md` records the decision, the three rejected shapes (a blob per session, a database per session, the file beside the database), why the start date keys the history, the resume cursor the rows need where one file needed none, and the unchanged one-day retention. `CHANGELOG.md` gains an `Unreleased` bullet naming the break for someone upgrading with `session-*.json` files on disk. `README.md`'s line counts moved to ~10,200 source and ~22,600 tests; `GLOSSARY.md` is unchanged.
