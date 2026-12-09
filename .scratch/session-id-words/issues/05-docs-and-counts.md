# Record the decision and refresh the counts

Type: task
Status: resolved
Blocked by: 04

## Goal

The docs describe the id the code now mints, and the README's line counts describe the code.

## Behavior

- `docs/adr/0018-a-session-id-is-three-words.md`: new ADR recording three distinct words from a curated list, the redraw on collision, and the split that leaves debug logs and temp files on twelve random characters. It answers why not four words, and why not one generator for both.
- `docs/adr/0017-a-session-is-keyed-by-its-id.md:17`: correct the sentence claiming an id is twelve base64url characters, pointing at 0018.
- `CHANGELOG.md`: an entry — session ids are a user-visible string users retype and address mail with.
- `GLOSSARY.md`: the **Session** entry, if it names the id's shape.
- `./agent-pnpm-run.sh cloc`: `src/wordlist.ts` and its test add roughly a thousand source lines each; if either figure has crossed the nearest hundred, update the README.

## Acceptance criteria

- No document still claims a session id is twelve base64url characters.
- The README's source and test counts match `cloc` at the nearest hundred.
- `./agent-pnpm-run.sh ci` passes, including `test-counts`.

## Files

- `docs/adr/0018-a-session-id-is-three-words.md` — new
- `docs/adr/0017-a-session-is-keyed-by-its-id.md`
- `CHANGELOG.md`, `GLOSSARY.md`, `README.md`

## Comments

2026-12-08 — Implemented. `docs/adr/0018-a-session-id-is-three-words.md` records the format, the redraw and the split from filename tokens, with eight considered options including four words and one generator for both. `docs/adr/0017-a-session-is-keyed-by-its-id.md` gains the same blockquote amendment [ADR-0016](../../docs/adr/0016-a-session-is-an-identity-a-process-hosts.md) carries, pointing at 0018 and saying why the prefix-matching option stays rejected now that it is cheaper to type. `CHANGELOG.md` has the entry. `GLOSSARY.md` needed no change — it never named the id's shape. `cloc`: 11,455 source and 23,690 tests, so the README moved to ~11,500 and ~23,700. `./agent-pnpm-run.sh ci` passes with 1429 tests.
