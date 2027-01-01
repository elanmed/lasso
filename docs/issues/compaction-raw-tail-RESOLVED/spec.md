# Compaction keeps a raw tail

## Problem Statement

**Compaction** rewrites everything before the last user message: the current **Turn** survives verbatim and every turn before it is reachable only through a 5,000-token summary. Recent work — the file just read, the error just seen, the command the agent is halfway through — is the most expensive thing to lose and the thing a summary renders worst, and the messages still fit comfortably in the window when it happens.

## Solution

A **Compaction** keeps the most recent turns raw, up to 0.15 of the context window, and summarises only what is older. The boundary lands on a user message, so no **Turn** is split; the newest **Turn** is kept raw even when it alone exceeds the budget. Everything else about **Compaction** stays as it is.

## User Stories

1. As an agent, I want the turns I just worked through to survive a **Compaction** verbatim, so that details the summary drops are still in front of me.
2. As an agent, I want that tail to be as large as a fixed share of the window, so that a bigger model keeps more recent work.
3. As an agent, I want the tail cut at a user message, so that a **Turn** never arrives half summarised and half raw.
4. As an agent, I want the **Turn** I am in kept raw whatever its size, so that work in progress is never summarised underneath me.
5. As an agent, I want the tail to become summarised at the next **Compaction** if it is then old enough, so that the window still comes back down.
6. As a user, I want the trigger, the summary reserve and the summary chain unchanged, so that the amount a **Compaction** frees stays predictable.
7. As a user, I want the token accounting after a **Compaction** to include the raw tail and the summaries, so that `/tokens` and the trigger stay correct.

## Implementation Decisions

- **A raw tail share of the context window**: 0.15, beside the existing compaction ratios, measured with the same approximate token counting as the rest of the accounting.
- **The boundary is a user message.** The tail is the shortest run of whole **Turns** from the end that reaches the share; everything older than the boundary is what gets summarised.
- **The newest turn is always kept raw**, even when it alone exceeds the share, which is the current behaviour for that case.
- **Only what would be summarised is chunked and summarised**, and the chunking itself — tool-call/result units, the per-chunk context budget — is untouched apart from operating on the shorter run of messages.
- **Summaries, their chain, the merge rule and the protected Key facts are untouched.**
- **No file-state record**: file paths already belong in Key facts, and modified files are re-derivable from the working tree.
- **The trigger and the reserves are untouched**: the compaction still fires at 0.95 of the window, and the 0.25 summary reserve still holds; the raw tail is a floor after compaction, not a reserve before it.
- **The accounting after compaction** counts the summaries plus the raw tail plus the input overhead, as it counts summaries plus remaining messages today.

## Testing Decisions

Tests assert which messages survive a **Compaction** raw and which are sent to be summarised, and that the numbers the trigger reads reflect the raw tail.

- The compaction suite drives a conversation of several turns over a context window small enough to make the share meaningful, and asserts that the messages before the boundary were summarised and the ones after it were not.
- The boundary case: a **Turn** that straddles the share is kept whole and its predecessor summarised.
- The newest-turn case: a single **Turn** larger than the share is kept raw, as today.
- The follow-up case: after the tail is summarised at a later compaction, the projected conversation is summaries plus the new tail.
- The accounting case: the token count set after a compaction includes the raw tail.
- Prior art: the existing compaction suite, which builds conversations and asserts on the projected messages and the summarisation calls.

## Out of Scope

- Any change to summarisation prompts, the summary chain, summary merging, or the protected Key facts.
- Carrying file state, read paths, or any session record of touched files across a compaction.
- Bounding **Tool** results, which is a separate spec.
- Keeping thinking blocks or serialising messages differently for the summariser.
- Changing the 0.95 trigger, the 0.25 summary reserve, the 5,000-token summary size, or the overhead warning.
- Forking or compacting across sessions.

## Further Notes

Item 3 of `harness-comparison-lasso-vs-pi.md`, narrowed: the comparison suggested keeping more recent raw tokens and carrying file state forward; only the raw tail is taken. pi keeps 20,000 tokens raw and adds the file lists; here the tail is a share of the window, and file paths stay the summariser's job under the existing Key facts rule. No glossary term and no ADR: **Compaction** already names the process, and the share is a number beside the existing ones.
