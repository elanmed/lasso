# 03: `/id` prints the session's address

**What to build:** A command that answers "what is my session id" without a pager. `/id` prints the current session id, and names the **Session** it was forked from when there is one. The data comes from state, so it works with no database read and with a store that predates the change.

**Blocked by:** 02

**Status:** resolved

- [x] `/id` prints the current session id alone when the **Session** was not forked
- [x] `/id` prints the id followed by the fork source when it was
- [x] The fork source reaches state during `/fork` rather than being read back from the database
- [x] `/id` appears in the command table with its description, and in the keypress path the other no-argument commands use
- [x] Tests: the exact output for both shapes, asserted as whole strings

## Comments

Implemented as `printSessionId` in `commands.ts`, plus an `id` descriptor so `/id` is in the builtin list and its keypress path. It reads `sessionId` and `forkedFromSessionId` from state and prints `<id>` or `<id> (forked from <source>)`; the source reaches state through `beginSession`, one step after the registry row records it.
