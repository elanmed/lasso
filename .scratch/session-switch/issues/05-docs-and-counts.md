# 05: Docs, counts and CHANGELOG

**What to build:** The repository describes the session switch instead of `/clear`: the README's command table and any hint text name `/new`, the CHANGELOG records the breaking removal of `/clear` and the new meaning of `/resume`, and the stated source and test line counts match the code as it now is.

**Blocked by:** 03, 04

**Status:** resolved

- [x] The README documents `/new` and a literal `/resume`, and `/clear` appears nowhere as a command
- [x] Any hint, warning or usage text naming `/clear` names `/new`
- [x] The CHANGELOG records the removal of `/clear`, the arrival of `/new`, and that resuming now adopts the resumed **Session**'s identity
- [x] The README's source and test line counts match the code after the change
- [x] No documentation contradicts `GLOSSARY.md` or [ADR-0016](../../../docs/adr/0016-a-session-is-an-identity-a-process-hosts.md)

## Comments

2026-12-06 — Implemented. The README's command table lists `/new` with what it does, its history bullet and `/resume` description describe switching rather than restoring, and the keymaps example binds `new`; `/clear` appears nowhere outside ADR-0016, which records why it was removed. The CHANGELOG's Unreleased section records the `/clear` → `/new` replacement, `/resume` adopting the stored session, and the mail cursor surviving the end of a process. ADR-0016 now describes the shared end-then-begin rather than naming a `switchSession()` that does not exist, and says which half only `/new` does. `session.ts` was left with one `beginSession` for the duplicated identity swap. Counts re-read from `cloc`: source ~10,400, tests ~23,400.

Review, 2026-12-06 — two-axis review over tickets 03–05 moved more than the docs. `beginSession` joined `endSession` in the session registry module and now takes the id its callees always took, so the ADR's "one end-then-begin" is where the code is; every switch zeroes the per-session usage counters, which corrects the sentence that gave that job to `/new` alone and matches the decision; the liveness refusal moved ahead of the history load so a live target with no rows is refused as running rather than as missing; `resetConversation` went with `clearCommand`, its last caller; `config.test.ts`'s keymap fixtures stopped saying `clear`; and the test fixtures for a stored session became `addStoredSession` in `test-helpers.ts`. Counts re-read after that: source ~10,400, tests ~23,500.
