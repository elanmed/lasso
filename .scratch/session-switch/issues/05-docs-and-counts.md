# 05: Docs, counts and CHANGELOG

**What to build:** The repository describes the session switch instead of `/clear`: the README's command table and any hint text name `/new`, the CHANGELOG records the breaking removal of `/clear` and the new meaning of `/resume`, and the stated source and test line counts match the code as it now is.

**Blocked by:** 03, 04

**Status:** ready-for-agent

- [ ] The README documents `/new` and a literal `/resume`, and `/clear` appears nowhere as a command
- [ ] Any hint, warning or usage text naming `/clear` names `/new`
- [ ] The CHANGELOG records the removal of `/clear`, the arrival of `/new`, and that resuming now adopts the resumed **Session**'s identity
- [ ] The README's source and test line counts match the code after the change
- [ ] No documentation contradicts `GLOSSARY.md` or [ADR-0016](../../../docs/adr/0016-a-session-is-an-identity-a-process-hosts.md)
