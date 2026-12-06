# 03: `/id` prints the session's address

**What to build:** A command that answers "what is my session id" without a pager. `/id` prints the current session id, and names the **Session** it was forked from when there is one. The data comes from state, so it works with no database read and with a store that predates the change.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] `/id` prints the current session id alone when the **Session** was not forked
- [ ] `/id` prints the id followed by the fork source when it was
- [ ] The fork source reaches state during `/fork` rather than being read back from the database
- [ ] `/id` appears in the command table with its description, and in the keypress path the other no-argument commands use
- [ ] Tests: the exact output for both shapes, asserted as whole strings

## Comments
