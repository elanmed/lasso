# 04: Both listings order by recency

**What to build:** The two session lists ordered by the thing each is about. `/sessions` puts the most recently active **Session** first, live rows above dead ones; bare `/fork` puts the newest conversation first. The fork list also shows ids, which is what makes an id worth typing.

**Blocked by:** 01

**Status:** resolved

- [x] `/sessions` orders by `last_alive_at` descending within the live group and within the dead group
- [x] A **Session** that has just heartbeat is first, and `startedAt` is never re-stamped to achieve it
- [x] Bare `/fork` lists `session_history` by `started_at` descending
- [x] Each bare `/fork` row shows its index and its id, with no start date as the label
- [x] Tests: `/sessions` order across three rows differing only in `last_alive_at`, bare `/fork` order across three rows differing only in `started_at`, asserted as whole rendered strings

## Comments

Implemented: `listSessionRecords` orders by `last_alive_at DESC, session_id` so a session that just heartbeat sorts first without touching `started_at`, `listSavedSessions` orders by `started_at DESC`, and bare `/fork` renders `- **<idx>**: <sessionId>`. The `/sessions` pager test now asserts the most-recently-active-first order it renders, and the two-row registry fixtures differ by `lastAliveAt` where they used to differ by id alone.

Review, 2026-12-06 — the `/sessions` ordering test varied `startedAt` alongside `last_alive_at`, so `ORDER BY started_at DESC` would have passed it. Every row in that fixture now shares `startedAt: 0` and differs only in heartbeat, which leaves the expected order unreachable by start time. Bare `/fork`'s order test grew a third session, and `session.test.ts` asserts `listSavedSessions()` after a fork, which pins both that the source keeps its `startedAt` and that the fork gets the process's clock.
