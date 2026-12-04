# Paging opens at the end of the timeline

Type: task
Status: resolved

## Goal

A **Paged** timeline view reads like terminal scrollback: the oldest entry is at the top, the newest at the bottom, and the pager opens on the bottom so the first thing a **User** sees is now and scrolling up walks backwards in time.

## Behavior

- `openWithPager({ initialContentStr, contentType, anchor })` takes a required `anchor: "start" | "end"`. The 15 document call sites pass `"start"`; `/history`, `/mail` and `/summaries` pass `"end"`.
- `anchor` reaches the pager command in three ways:
  - the `less` fallback becomes `less +G <quoted file>`;
  - the `bat` command gains `--pager "less +G"`, which overrides `BAT_PAGER` for those views only, because bat has no way to forward arguments to the pager it picks;
  - `LASSO_PAGER` gains a `__ANCHOR__` placeholder, substituted the same raw way `__FILE__` is — `+G` when `anchor` is `"end"`, the empty string when `"start"`, with no whitespace cleanup.
- `$PAGER` is not given the anchor. It is a system-wide fallback that lasso only appends a quoted path to, and injecting `+G` into a `more` would be a guess. A `$PAGER` user gets the corrected ordering and their pager's own opening position.
- The three timeline views drop `.toReversed()` and print oldest first, and they join entries with a blank line instead of `\n\n---\n\n`. Each entry keeps its own header (`<date>  *role*`, `**→ sent to …**`, `## Summary <n> …`).
- Nothing else about the paged documents changes: `/config`, `/tools`, `/skills`, `/context`, `/commands`, `/editpage`, `/lastresponse`, `/lastmessage`, `/lastdiff`, `/resume`, `/sessions`, `/processes`, `/reload` and the invalid-command page keep their current order and open at the top.
- The terminal output is the only thing that changes. No new env var, no second pager variable, no alternate screen, no in-app scroll mode.

## Acceptance criteria

- With `bat` available and no `LASSO_PAGER`/`$PAGER`, a paged view with `anchor: "end"` spawns `bat <flags> --paging=always --pager "less +G" <quoted path>`, and one with `anchor: "start"` spawns `bat <flags> --paging=always <quoted path>` exactly as today.
- With `bat` unavailable, `anchor: "end"` spawns `less +G <quoted path>` and `anchor: "start"` spawns `less <quoted path>`.
- With `LASSO_PAGER='less __ANCHOR__ __FILE__'`, `anchor: "end"` spawns `less +G <path>` and `anchor: "start"` spawns `less  <path>` — `__ANCHOR__` becoming the empty string leaves the second space, and that is the documented behavior.
- With `PAGER=more`, both anchors spawn `more <quoted path>`.
- `pageHistory` writes the oldest transcript entry above the newest, and no `---` rule appears between entries; `pageMail` writes the oldest note above the newest; `pageSummaries` writes `Summary 1` above `Summary 2`, so the numbering now ascends down the document.
- `/tools` and `/config` still load at the top in their current order.
- `src/commands.test.ts` covers the four pager-command shapes, both anchors, the `__ANCHOR__` substitution and the ordering of the three timelines; `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts` — `openWithPager` takes `anchor`, builds `+G`, `--pager "less +G"` and the `__ANCHOR__` substitution; `pageHistory`, `pageMail` and `pageSummaries` flip order, drop the rules and pass `anchor: "end"`; the remaining 15 call sites pass `anchor: "start"`
- `src/test-helpers.ts` — `batPagerCmd` takes the anchor so it can build the end-anchored bat command
- `src/commands.test.ts` — pager command shapes, `__ANCHOR__` and the three timelines' ordering
- `README.md` — the `LASSO_PAGER` row documents `__ANCHOR__`, and the `/history`, `/mail` and `/summaries` rows say the view opens at the newest entry

## Comments

Grilling, 2026-12-02. Seven decisions, settled in order:

- **Problem**: the pager fought the direction you scroll. `pageHistory`, `pageMail` and `pageSummaries` reversed their entries, so the newest sat at the top and scrolling *down* went back in time — the opposite of a terminal, where the bottom is now. The complaint was orientation, not the pager's existence; the keeper is the external pager, not an in-app scroll mode.
- **Ordering and anchor**: chronological, opening at the end, so the bottom of the document is now and scrolling up is the past.
- **Scope**: the three time-ordered views only. `/processes` numbers its entries 1..n, `/sessions` groups alive before dead, `/tools` and `/skills` are curated lists — their first line is the beginning of the thing, and bottom-anchoring them would tax every read to buy consistency with a metaphor that does not apply to a document. The rule is *anchor where the reading starts*.
- **Declared per call site**: a required `anchor` argument rather than a default, so every new paged view has to say which kind it is.
- **Enforcement is partial and honest**: `+G` where lasso builds the command; `$PAGER` and a bare `LASSO_PAGER` template open where their owner says. Bat is overridden for the timelines because otherwise nothing anchors on any machine where bat exists.
- **`__ANCHOR__` over an env var**: one substitution channel, the one the user already edits, rather than a second one that every wrapper script would have to learn to read.
- **Paper trail**: this issue only. No ADR — cheap to reverse, visible at the call site. No `GLOSSARY.md` change — no new domain noun; "pager" stays ordinary vocabulary.

Rejected along the way: bottom-anchoring every view (uniform, but wrong for documents); a second pager variable for timelines (the project already tried per-view pager vars and `refactor: use a shared pager setting for all views` collapsed them); injecting `+G` into `$PAGER` (breaks `more`); a `LASSO_PAGE_ANCHOR` env var for wrapper scripts (nobody writes wrappers for this yet); keeping the `---` rules (a rule between every entry is the loudest thing in a document you scroll through by the dozen); and replacing the external pager with an in-app scrollback viewer (a pager lasso writes is a worse pager than the one the user chose).

## Comments

Built as four slices: the pager command shapes, then the three timelines. `openWithPager` takes a required `anchor`, so the compiler named all 19 call sites; the 16 documents — `/config` twice, for its typed and keypress paths — pass `"start"`, and `pageHistory`, `pageMail` and `pageSummaries` pass `"end"`. The anchor reaches the pager three ways and is deliberately absent from a fourth: `+G` on the `less` fallback, ` --pager "less +G"` on the `bat` command, and `__ANCHOR__` substituted raw into `LASSO_PAGER` beside `__FILE__` — raw meaning the empty substitution leaves `less  <path>` with its double space, which a test pins. `$PAGER` still gets only a quoted path.

The three timelines drop `.toReversed()` and join with a blank line, so the numbering in `/summaries` ascends down the document and no `---` rule stands between entries. `batPagerCmd` in `test-helpers.ts` takes the anchor and builds the end-anchored bat command, so the twelve calls that assert a pager command state which kind of view they are. `README.md` documents `__ANCHOR__` and the three rows say where the view opens; the changelog carries the entry the ticket did not list.
