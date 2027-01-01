# 01: A Compaction keeps a raw tail

**What to build:** A **Compaction** summarises only the messages older than a boundary 0.15 of the context window from the end of the **Conversation**, landed on a user message so no **Turn** is split, and keeps everything newer raw. A newest **Turn** larger than the share is kept raw whole. The trigger, the summary reserve, the chunks, the summary chain and the post-compaction token accounting are otherwise unchanged, with the accounting now counting the raw tail.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Messages after the boundary are not summarised and are replayed verbatim
- [ ] Messages before the boundary are summarised in the same chunks and by the same prompts as before
- [ ] The boundary lands on a user message: a **Turn** is never split between summarised and raw
- [ ] A single newest **Turn** larger than 0.15 of the window is kept raw whole, and its predecessors are summarised
- [ ] Total raw tokens kept are the fewest whole **Turns** from the end that reach 0.15 of the window
- [ ] The token count recorded after a compaction includes the raw tail
- [ ] The compaction trigger is still 0.95 of the window and the summary reserve still 0.25
- [ ] The summary chain, its merge rule and the Key facts prompts are unchanged
