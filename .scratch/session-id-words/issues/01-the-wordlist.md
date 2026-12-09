# The curated wordlist

Type: task
Status: ready-for-agent

## Goal

`src/wordlist.ts` exports the one word pool session ids draw from: about a thousand lowercase words, curated so every entry can be read aloud, spelled after hearing it, and typed without a copy-paste.

## Behavior

- `src/wordlist.ts`: a new leaf module exporting one array of about a thousand words. Sorted, no duplicates, every entry matching `^[a-z]{3,9}$`, ASCII only. Nothing else in the module — no picker, no pattern, no test hook.
- Curation, applied when compiling the list: common words, no homophones (`read`/`red`, `bare`/`bear`), no proper nouns, no profanity, no plural shadowing its own singular (`tiger`/`tigers`), nothing off-by-a-letter from another entry in the list.
- `src/wordlist.test.ts`: asserts the size is at least 1000, that no word repeats, that the array is sorted, and that every entry matches `^[a-z]{3,9}$`.

## Acceptance criteria

- `wordlist.length >= 1000`, all entries distinct, all matching `^[a-z]{3,9}$`, array sorted.
- The module imports nothing.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/wordlist.ts` — new
- `src/wordlist.test.ts` — new
