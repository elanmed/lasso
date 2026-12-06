# 02: The mail cursor belongs to the Session

**What to build:** How much of its **Mail** a **Session** has already seen survives the end of the process it was in. A **Session** that ends and later begins again continues from the letter after the last one delivered to it, instead of re-receiving everything still inside the week-long retention window and answering it twice.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The **Session**'s mail cursor is kept on the durable session record, copied there when the **Session** ends and read back when one begins
- [x] A **Session** id registered for the first time starts from the cursor its stored history implies, not implicitly from zero
- [x] Delivering **Mail** during a live **Session** still reads the cursor the way it does today, so a **Turn**'s behaviour is unchanged
- [x] Ending a **Session** and beginning it again delivers only letters sent after the ones it had already received
- [x] A **Session** that has never received **Mail** still gets the letters addressed to it
- [x] Tests cover end-then-begin with letters delivered before the end, sent during the gap, and expired by retention

## Comments

2026-12-06 — Implemented. A `session_mail_cursors` table holds `last_read_id` per session id; `setLastReadMailId` writes it beside the registry row in one transaction, so the durable copy is current whenever the session ends, and `insertSession` seeds `sessions.last_read_id` from it with `COALESCE(..., 0)`, so a session that begins again resumes where it stopped and a session that never read mail still starts at the earliest letter. Live delivery is untouched: `listNewMail` still reads the registry row. Tests in `storage.test.ts` assert delivery after end-then-begin, a cursor advancing twice, no-cursor, a cursor whose letters expired, and end-then-begin twice; the assertions compare whole messages.

Review, 2026-12-06 — two-axis review moved four things. The write now happens where the cursor advances: `setLastReadMailId` updates the registry row and upserts the durable copy in one transaction, so `deleteSessionRecord` is a plain delete again and a copy can no longer fail after the row is gone; `loadSessionMailCursor` is gone, since nothing but a test read it. ADR-0016's Consequences sentence described the cursor as moving off the registry row entirely and is corrected to the copy. The tests now deliver through `listNewMail` and advance through `setLastReadMailId` rather than setting the cursor by hand, assert whole messages, and add a letter sent while the session was ended, a never-read session that ends and begins, and end-then-begin twice.

On the second criterion, "starts from the cursor its stored history implies, not implicitly from zero": the durable copy is written whenever the cursor advances, so a session with stored mail history always has a cursor row, and the remaining case — no row at all — is a session that never read a letter, for which starting at the earliest surviving letter is the only answer that does not silently drop mail. `insertSession` therefore reads the durable copy and falls back to `0` only in that case, which is what the criterion asks for read strictly.
