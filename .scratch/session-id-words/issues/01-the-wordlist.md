# The curated wordlist

Type: task
Status: resolved

## Goal

`src/wordlist.ts` exports the one word pool session ids draw from: about a thousand lowercase words, curated so every entry can be read aloud, spelled after hearing it, and typed without a copy-paste.

## Behavior

- `src/wordlist.ts`: a new leaf module exporting one array of a thousand words. Sorted, no duplicates, every entry matching `^[a-z]{3,9}$`, ASCII only. Nothing else in the module — no picker, no pattern, no test hook.
- Curation, applied when compiling the list: common words, no homophones (`read`/`red`, `bare`/`bear`), no proper nouns, no profanity, no plural shadowing its own singular (`tiger`/`tigers`), and no two entries the ear confuses — homophones, or a pair differing only by a letter that sounds the same (`b`/`v`, `p`/`t`, `c`/`z`, `m`/`n`, `s`/`f`). Spellings a letter apart that sound clearly different stay (`bath`/`path`, `acting`/`action`, `ability`/`utility`), because a misheard word yields an id that does not exist and the user tries again, where the alternative costs a third of the pool.
- `src/wordlist.test.ts`: asserts the size is at least 1000, that no word repeats, that the array is sorted, and that every entry matches `^[a-z]{3,9}$`.

## Acceptance criteria

- `wordlist.length >= 1000`, all entries distinct, all matching `^[a-z]{3,9}$`, array sorted.
- The module imports nothing.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/wordlist.ts` — new
- `src/wordlist.test.ts` — new

## Comments

2026-12-08 — Implemented. `src/wordlist.ts` holds exactly 1000 sorted, distinct words, all matching `^[a-z]{3,9}$`, compiled from the EFF long list intersected with a common-English frequency list so every entry is both ordinary and unambiguous to spell, then pruned of function words, abbreviations, brands, place names, personal names, months, adult vocabulary and plurals. `src/wordlist.test.ts` asserts the length, duplicate-freeness, sort order and the per-entry pattern, each as a whole-array or whole-value comparison.

Code review, curation: the rule as originally written — "nothing off-by-a-letter from another entry" — was not met (982 edit-distance-1 pairs, e.g. `bath`/`path`/`math`, `acting`/`action`/`active`) and enforcing it would have dropped 286 of the 1000 words. The rule is now what the id has to survive: no homophones and no pair differing only by a same-sounding letter (`b`/`v`, `p`/`t`, `c`/`z`, `m`/`n`, `s`/`f`), while near-spellings that sound different stay, because a misheard word produces an id that does not exist and the user retries. ADR 0018 says the same and gives the trade.
