# 04: Both listings order by recency

**What to build:** The two session lists ordered by the thing each is about. `/sessions` puts the most recently active **Session** first, live rows above dead ones; bare `/fork` puts the newest conversation first. The fork list also shows ids, which is what makes an id worth typing.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `/sessions` orders by `last_alive_at` descending within the live group and within the dead group
- [ ] A **Session** that has just heartbeat is first, and `startedAt` is never re-stamped to achieve it
- [ ] Bare `/fork` lists `session_history` by `started_at` descending
- [ ] Each bare `/fork` row shows its index and its id, with no start date as the label
- [ ] Tests: `/sessions` order across three rows differing only in `last_alive_at`, bare `/fork` order across three rows differing only in `started_at`, asserted as whole rendered strings

## Comments
