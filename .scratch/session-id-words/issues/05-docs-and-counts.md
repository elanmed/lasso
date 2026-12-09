# Record the decision and refresh the counts

Type: task
Status: ready-for-agent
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
