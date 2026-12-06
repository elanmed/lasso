# 02: The mail cursor belongs to the Session

**What to build:** How much of its **Mail** a **Session** has already seen survives the end of the process it was in. A **Session** that ends and later begins again continues from the letter after the last one delivered to it, instead of re-receiving everything still inside the week-long retention window and answering it twice.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The **Session**'s mail cursor is kept on the durable session record, copied there when the **Session** ends and read back when one begins
- [ ] A **Session** id registered for the first time starts from the cursor its stored history implies, not implicitly from zero
- [ ] Delivering **Mail** during a live **Session** still reads the cursor the way it does today, so a **Turn**'s behaviour is unchanged
- [ ] Ending a **Session** and beginning it again delivers only letters sent after the ones it had already received
- [ ] A **Session** that has never received **Mail** still gets the letters addressed to it
- [ ] Tests cover end-then-begin with letters delivered before the end, sent during the gap, and expired by retention
