# 01: `getUnicodeChar` reads its flag from the caller

**What to build:** `getUnicodeChar(char, asciiOnly)` moves from `printing.ts` to `utils.ts` with the ascii flag as a required argument, and its call sites in `printing.ts`, `commands.ts`, `compaction.ts` and `turn.ts` pass `getState().config.asciiOnly`. No output changes.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `getUnicodeChar` is exported from `utils.ts` and gone from `printing.ts`
- [ ] Every call site passes `getState().config.asciiOnly`; the flag is not read inside the function
- [ ] With `asciiOnly` true the mapped replacement is returned and with it false the character itself, for each character in the map
- [ ] An unknown character still asserts
- [ ] No test asserts the old single-argument call
