# Session ids a human can say out loud

## Problem Statement

A **Session**'s id is `crypto.randomBytes(9).toString("base64url")` — twelve characters of mixed-case alnum drawn in `getShortId()` (`src/utils.ts:164`). It is the string a user reads off a `/fork` hint, retypes into `/fork <id>`, and hands to another **Session** as a **Mail** recipient, and it is unreadable, unspeakable and unmemorable: `4Kd2xQ9fLm1A` transposed is a letter to the wrong session, and nobody can read one aloud to a colleague.

The same function also names things no human reads — `debug-<id>.log` (`src/app.ts:335`) and the temp files behind the editor, recorder and pager (`src/paths.ts:15`) — so its twelve random characters are exactly right there and exactly wrong as an address.

## Solution

A **Session**'s id becomes three distinct words joined by dashes: `amber-tiger-lantern`. Words come from a curated list committed with the source, are drawn uniformly, and no word repeats inside one id. Ids already in the store keep their old form and nothing migrates.

The generator that names debugging artefacts is left alone. `getShortId()` keeps its twelve base64url characters and its two callers, and a new `generateSessionId()` serves the three callers that mint a **Session**.

Because a three-word draw carries about thirty bits instead of seventy-two, and because the store keeps every session it has ever seen, a collision is no longer negligible — and a collision today is silent: the insert fails on the primary key, and the failing session goes on running unregistered, absent from `/sessions` and unaddressable by **Mail**. So a new id is checked against the store before it is kept, and redrawn until it is free.

## User Stories

1. As a user, I want a session id I can read aloud, so that I can pass it to someone without spelling out letters.
2. As a user, I want a session id I can retype from memory, so that `/fork <id>` doesn't need a copy-paste.
3. As a user reading `/sessions`, I want the ids to look like the ids I type, so that recognising a session in the list and acting on it are the same act.
4. As a user, I want two sessions never to share an id, so that mail and `/fork` always reach the one I meant.
5. As a user starting a session while the store is crowded, I want my session to be registered anyway, so that it appears in `/sessions` and can receive mail.
6. As a user with sessions saved from before this change, I want them to keep working, so that `/fork <old-id>` and old mail addresses still resolve.
7. As a user, I want one id per session rather than one per artefact, so that a session's debug log isn't named with an id the session doesn't have.

## Implementation Decisions

**Two generators, not one.** `generateSessionId()` in `src/utils.ts` mints **Session** ids. `getShortId()` stays byte-for-byte as it is, and keeps its two callers: the debug-log filename in `src/app.ts:335` and the temp filename in `src/paths.ts:15`. Its three session callers — the initial id in `src/state.ts:166`, the `/new` and `/fork` id in `src/sessions.ts:106`, and the subagent's id in `src/subagents.ts:78` — move to the new function.

**The wordlist is source.** `src/wordlist.ts` exports one sorted, deduplicated array of about a thousand lowercase words. Every position draws from the whole list. Curation is the point: common words, three to nine letters, unambiguous when spoken, no homophones (`read`/`red`, `bare`/`bear`), no proper nouns, no profanity, no plural shadowing its own singular, ASCII only. A test asserts the size, the absence of duplicates, that the array is sorted, and that every entry matches `^[a-z]{3,9}$`.

**Three words, distinct, dashed.** `generateSessionId()` draws three words, redrawing any word already in the id, and joins them with `-`. Roughly thirty bits, around twenty characters, and the result matches `^[a-z]{3,9}(-[a-z]{3,9}){2}$`.

**A uniform draw.** Each word is chosen with `crypto.randomInt(0, wordlist.length)`. Taking a modulus of `randomBytes` would weight the low end of the list and quietly cost entropy the thirty-bit budget cannot spare.

**The collision check lives where registration lives.** `generateSessionId()` stays a leaf with no knowledge of storage. `sessions.ts` guards: on registration, while the id exists in the store, draw again and `setState` the new id — so a redrawn id is the id the running session actually carries, not a value that dies at the call site. An id supplied through `LASSO_SESSION_ID` skips the loop: a subagent's id is its parent's address for it, and changing it would break the report the parent is waiting for.

**The check is a query, not a failed insert.** Storage gains a `sessionIdExists(sessionId)` read, because `insertSession` reports every failure as one `false` — a primary-key conflict is indistinguishable from a broken database, so a retry loop driven by its return value would redraw on a locked file.

**Old ids stay.** `session_id` is `TEXT PRIMARY KEY` on both `sessions` and `session_history`, with no shape constraint, no `CHECK`, and no migration machinery in the schema — so base64url and word ids coexist and saved sessions keep resolving. No backfill: it would rewrite primary keys, both foreign keys and every history row to buy uniformity nobody sees.

**The id stays opaque.** Nothing parses an id, splits on `-`, or prefix-matches it; matching is exact equality, as ADR-0017 settled. Words make "just type the first word" tempting, and that is the change that would tie every future id format to a matching rule.

**Test seams follow the split.** `src/deps.ts` gains `randomDeps` in the established shape of `fsDeps` and `processDeps`: a coarse `sessionId()` that returns a finished id (defaulting to the real three-word draw) and a `randomIndex(n)` that the draw goes through. `setupTestContext` mocks `sessionId()` to `test-uuid`, so the fixture ids the suite already expects stay exactly as they are, and `mockShortId` goes on serving the filename tests. A test that cares how an id is spelled mocks `randomIndex` instead and walks the real joining and repeat-rejection.

**The words are not a nickname.** No display name, no short handle, no alias registry: the id is the words, printed in full wherever an id is printed today. No column that renders an id is fixed-width, so nothing needs truncating.

## Testing Decisions

A good test asserts what a user or the database can see — the id a session carries, the row that exists afterwards, the mail that resolves — and never the internals of a draw. Expectations are written literally.

`generateSessionId()` is tested directly with `randomDeps.randomIndex` mocked: three words joined by dashes, a repeated draw redrawn rather than joined (`[0, 0, 1]` yielding the first, third and second distinct entries), the shape asserted against the pattern above, and the draw asserted to ask for an index in `[0, wordlist.length)`.

The guard is tested through registration with a fake database: an id already present in `sessions` is redrawn and the row that lands is the redrawn one, the session's state id after registration is the id it registered under, an id arriving by `LASSO_SESSION_ID` is kept even when the store already holds it, and a store that cannot be read leaves the session registered under the id it started with rather than looping.

Coexistence is tested through a store holding a base64url row: `/sessions` lists both shapes, `/fork <base64url-id>` still resolves, and mail addressed to the old id still arrives.

`src/wordlist.ts` gets its own test for size, duplicates, sort order and the per-entry pattern, so a hand-edit that pastes `Tiger` or `tigers` fails there rather than in a session that cannot be typed.

## Out of Scope

- Changing the debug-log or temp-file naming; `getShortId()` and its twelve characters stay.
- Migrating, rewriting or normalising ids already in the store.
- Prefix, fuzzy or first-word matching on ids; exact equality only.
- A remembered alias, display name or numeric handle beside the id.
- Non-ASCII words, capitalisation, digits, or a per-position word pool.
- Seeding the generator for reproducible ids in production.
- Changing the id's role in mail addressing, the `x-opencode-session` header, supervisor ownership or subagent environment variables — the id is passed where it was passed, only its spelling changes.

## Further Notes

Recorded as [ADR-0018](../../docs/adr/0018-a-session-id-is-three-words.md), which corrects the "twelve base64url characters" sentence in [ADR-0017](../../docs/adr/0017-a-session-is-keyed-by-its-id.md:17) that this change falsifies. `CHANGELOG.md` gets an entry: ids are a user-visible string that users retype.

`src/wordlist.ts` is a new source file of roughly a thousand lines, so `./agent-pnpm-run.sh cloc` runs and the README's line counts are updated if either has crossed the nearest hundred.
