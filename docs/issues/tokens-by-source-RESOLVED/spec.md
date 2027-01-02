# `/tokens` names where the tokens came from

`/tokens` prints one line per **Token area** — Chat messages, Context files, Harness and MCP tools, Base system prompt, Skill descriptions — so a session that is eating its context window shows *which area* is fat but not *which thing*. A 6,000-token **Context** load tells you nothing about whether it is the `AGENTS.md` in the project root, the global one, or a glob you added; a 9,000-token tool load tells you nothing about whether the **Harness** or one **MCP server** is responsible; the skills area hides the nested `AGENTS.md` files attached as context skills.

## Solution

The three areas that are assembled from several origins — Context files, Harness and MCP tools, Skill descriptions — gain indented origin sub-lines under their area line. Origins with no tokens are hidden, and an area's total becomes the sum of its origin lines, so the numbers add up rather than drifting from a separately measured total.

Context files: `AGENTS.md (cwd)`, `Global AGENTS.md`, `Context globs`.
Harness and MCP tools: `Harness`, then one `MCP <server name>` line per **MCP server**.
Skill descriptions: `Skills (local)`, `Skills (global)`, `Skill globs`, `Agent context files`.

Each origin is recorded at discovery time rather than guessed at print time, so the numbers agree with what was actually collected.

## User stories

1. As a user, I want to see how many tokens each `AGENTS.md` origin contributes, so that I know which file to trim.
2. As a user, I want the project-root `AGENTS.md` and the global one on separate lines, so that I can tell a repo's guidance from my own standing instructions.
3. As a user, I want context files pulled in by a glob on their own line, so that a broad pattern I forgot about shows up as the cost.
4. As a user, I want a context origin with no tokens to be hidden, so that the breakdown stays short.
5. As a user, I want the context area total to equal the sum of its origin lines, so that I can add them up and trust the result.
6. As a user, I want the Harness's own tools on one line, so that I can see what lasso itself costs me.
7. As a user, I want one line per MCP server, so that a single noisy server stands out.
8. As a user, I want MCP servers listed under the lines of the Harness, in the order they are configured, so that the common case reads top down.
9. As a user, I want a read-only session's tool set counted under `Harness`, so that the label names where the tokens went, not which internal set supplied them.
10. As a user, I want local skills and global skills on separate lines, so that a skill pack I installed globally is visible.
11. As a user, I want skills picked up by a skill glob on their own line, so that an include pattern's cost is visible.
12. As a user, I want the nested `AGENTS.md` files attached as context skills on their own `Agent context files` line, so that a stray guidance file in a subdirectory is findable.
13. As a user, I want a skill marked as not model-invocable to stay out of the origin lines, so that the sub-lines still add up to the area total.
14. As a user, I want a skill matched by a glob to count under `Skill globs` even when a skill directory also holds a copy, so that the breakdown matches what discovery actually loaded.
15. As a user, I want a root `AGENTS.md` matched by a context glob to count under `Context globs`, so that the breakdown matches what discovery actually loaded.
16. As a user, I want the sub-lines indented under their area line, so that the nesting is obvious at a glance.
17. As a user, I want the token count header to keep reporting the same grand total, so that nothing else about the command changes.
18. As a user, I want the breakdown refreshed by `/reload` along with everything else it re-reads, so that a new glob shows up without a restart.
19. As a user, I want the README's `/tokens` description to mention the breakdown, so that I know the sub-lines exist.
20. As a user, I want the `/context` and `/tools` pagers to keep listing one item per line, so that the overview and the detail stay distinct.

## Implementation Decisions

- **Areas stay, origins nest.** The five **Token area** lines keep their order and names; only the three assembled-from-several-origins areas gain sub-lines. Chat messages and Base system prompt are untouched.
- **Area totals are derived, not measured.** Each origin's token count is rounded to an integer first and the area total is the sum of those integers, so the printed numbers add up exactly. Two consequences: the framing text around skill descriptions is no longer counted, and the serialised punctuation between tools is no longer counted, so those two totals shift slightly downwards.
- **Origin is recorded at discovery time.** The **Context** entry record and the **Skill** record each gain a source field, set by the functions that collect them. Deriving origin at print time from a file path would mislabel an entry that a glob claimed before the built-in origin did, because discovery dedupes first-wins with glob matches first.
- **Tools need no new recording.** Harness tools are one map and each **MCP server**'s tools are a map keyed by server name, so the origin is already in hand; a read-only session's reduced set counts under `Harness`.
- **Skill origins count the same filtered set as the total.** Skills flagged as not model-invocable never reach the skills area, so they are excluded from the origin lines too.
- **Line order within an area is fixed** to the order shown in the Solution, with MCP servers appearing in configured order.
- **Number formatting and hidden zeros** match the existing area lines: rounded, locale-grouped, omitted at zero.
- **Modules touched**: the token accounting module (per-area counts and their pretty-printed block), the content state records, the **Context** discovery function and the **Skill** discovery function.
- **No config keys, no **Slash command** changes.** `/tokens` keeps its name, its header line and its trailing newline.

## Testing Decisions

A good test here reads `/tokens` output as a user would and asserts the whole printed block, and asserts the recorded source on discovered entries rather than re-deriving it. Tests only touch public behaviour: the printed block, the per-area counts, and the discovered records.

- **The printed `/tokens` block**, exercised through the existing slash-command seam that already tests `/tokens`: one test per breakdown case (context origins, tools origins, skill origins, hidden zeros, read-only harness).
- **The per-area counts**: the function that returns counts per area and its pretty-printer, asserted as whole objects so the derived totals are pinned.
- **Discovery**: the existing **Context** entry and **Skill** discovery suites, asserting the source each entry carries for glob matches, built-in origins and the `AGENTS.md` context skills.

Prior art: the existing `/tokens` test in the slash command suite; the token module suite that drives state and compares pretty output as a whole string; the **Context** entry and **Skill** discovery suites that drive a fake filesystem and glob results.

## Out of Scope

- Per-item token lines in `/tokens` — one line per file or per tool.
- Grouping the `/context` and `/tools` pagers by origin.
- Percentages per origin, or a per-origin share of the context window.
- Splitting Chat messages or Base system prompt by origin.
- A `Source:` filter, a new slash command, or a config key.
- Any change to how compaction or the context-window warning measure tokens.

## Further Notes

No glossary term or ADR is needed: every origin label is composed from existing glossary vocabulary (Context, Skill, Tool, Harness, MCP server), and the decisions are cheap to reverse. The README's `/tokens` row should mention the breakdown.
