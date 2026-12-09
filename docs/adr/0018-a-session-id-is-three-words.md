# A session id is three words

A session id was twelve characters of base64url from `crypto.randomBytes(9)`, and it was the string a user read off a `/fork` hint, retyped into `/fork <id>`, and handed to another **Session** as a **Mail** recipient — the whole of [ADR-0017](./0017-a-session-is-keyed-by-its-id.md)'s argument that one handle should address a session everywhere, spent on a handle nobody can say out loud. `4Kd2xQ9fLm1A` transposed is a letter to the wrong session, and no one reads one to a colleague without spelling it.

A session id is now three distinct words joined by dashes — `amber-tiger-lantern` — drawn from a curated thousand-word list in `src/wordlist.ts`, each word chosen by `crypto.randomInt` over the whole list and redrawn if it is already in the id. The list is the decision that matters: common words, three to nine letters, no homophones, no proper nouns, no profanity, no plural shadowing its own singular, ASCII only, and no two entries the ear confuses. Near-spellings that sound clearly different — `bath` and `path`, `acting` and `action` — are allowed and deliberately so: a misheard word produces an id that does not exist, so the cost of one is trying again, while excluding every spelling a letter apart would have cost roughly a third of the pool for a property the retry already covers. What a word list buys is not entropy but a string that survives being spoken, remembered and mistyped into something that still resolves to the session the speaker meant.

Thirty bits is less than seventy-two, and the store keeps every session it has ever seen, so a collision stopped being negligible in the way that matters: `insertSession` reported a primary-key conflict as one `false` among every other failure, `registerSession` ignored it, and the second session ran on unregistered — absent from `/sessions`, unaddressable by **Mail**. So a drawn id is checked against `sessions.session_id` before it is kept and drawn again while it is taken. An id handed to a child through `LASSO_SESSION_ID` is never redrawn: it is the address its parent is holding.

## Considered Options

- **One generator for both ids and filenames** — the twelve characters also name `debug-<id>.log` and `lasso-<prefix>-<id>.txt`. Rejected: a temp filename and a debug log are read only when something has already gone wrong, so words there buy nothing and lengthen every path; `getShortId()` keeps the job it was good at.
- **Four words, no collision check** — forty bits, enough that the store could grow for years. Rejected: seven more characters on every id a human types, to remove a query that costs one indexed lookup.
- **Rely on thirty bits alone** — smallest change, no storage work. Rejected: at a few thousand stored sessions a collision is about one in a hundred, and a collision is silent rather than loud.
- **A diceware dependency** — seven thousand words, free. Rejected: it is curated for memorability, not for saying aloud, and it is full of words that cannot be spelled after hearing them.
- **Modulo over `randomBytes`** — one draw, no rejection sampling. Rejected: it weights the low end of the list, which is exactly the entropy a thirty-bit id cannot spare.
- **Prefix matching so the first word is enough** — words make `/fork amber` tempting. Rejected: [ADR-0017](./0017-a-session-is-keyed-by-its-id.md) rejected prefix matching and ids stay opaque, exact match only; a short handle that reads the id is how every future id format gets tied to a matching rule.
- **Rewrite the ids already stored** — cosmetic uniformity. Rejected: it rewrites primary keys, both foreign keys and every history row to change a spelling, and `pnpm reset-state` exists for anyone who wants a clean store.
- **Check the live registry rather than the store** — no new query. Rejected: a saved session whose process exited is not in the registry, so the check would miss the rows that persist longest.

## Consequences

`storage.ts` gains `sessionIdExists`, a read rather than a failed insert because `insertSession` cannot distinguish a conflict from a broken database. `sessions.ts` owns the redraw: registration draws until the id is free and `setState`s the winner, so the id a session runs with is the id it registered under, and the initial id `state.ts` mints before the database is open is provisional until then.

`deps.ts` gains `randomDeps` beside `fsDeps` and `processDeps`, holding the uniform `randomIndex` the draw goes through and a `sessionId()` that returns a finished id, so tests keep the fixture ids they already assert on while a test that cares how an id is spelled mocks the index instead.

Session history, mail, the **Session registry**, `x-opencode-session` and supervisor ownership are unchanged: they carry an id and never look inside one, which is why a store holding both shapes works untouched and old ids keep resolving. The cost is one source file of a thousand lines, which is most of the reason the README's line counts move.
