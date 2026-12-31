# 02: bash owns its settle step

**What to build:** bash's entry gains `settleCall`, which diffs the temp files it wrote and cleans them up, and `settleToolCall` dispatches to the entry's `settleCall` instead of checking the tool name. A successful write call diffs then cleans; a failed one cleans without diffing; a Tool with no `settleCall` settles to nothing.

**Blocked by:** `01` (the entry is where `settleCall` lives)

**Status:** ready-for-agent

- [ ] A successful bash `create-update-delete` call diffs its temp files and cleans them up
- [ ] A failed bash `create-update-delete` call cleans its temp files without diffing
- [ ] A bash `read` call touches no temp files and no differ
- [ ] `settleToolCall` contains no tool-name check
- [ ] A settle for a Tool with no `settleCall` is a no-op
- [ ] The differ's own suite is unchanged
