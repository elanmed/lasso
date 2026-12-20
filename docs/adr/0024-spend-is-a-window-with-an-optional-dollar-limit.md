# Spend is a window with an optional dollar limit

The config key was `usageLimit`, with a required `duration` and a required `dollarAmount`, so a user who wanted only to see what they spend over a rolling window — no cap — had no way to ask for it: a `duration` with no `dollarAmount` was rejected by the schema. Naming only the cap also left the window the spend is summed over unnamed, and `dollarAmount` and `duration` named neither the cap nor the window.

The key is now `spendTracking`, with a required `window` and an optional `dollarLimit`, and the three things are named separately in the glossary: **Spend** is the dollar total, a **Spend window** is the rolling duration it is totalled over, and a **Dollar limit** is an optional cap on it. A config with no `dollarLimit` still tracks and shows **Spend**, formatted as the dollar figure in the window — `$12.34 in 12h` on the status line, `- 12h window: $12.34` in `/usage` — with the `of $100 limit` clause dropped. A config with `dollarLimit` prints exactly as before. The old `usageLimit` key is not aliased; the repo is pre-1.0 and takes no compatibility shims.

## Considered Options

- **Keep `usageLimit` and make `dollarAmount` optional** — the smaller diff. Rejected: a key named for a limit that often carries none, and field names that still say neither cap nor window.
- **Name the key `usage`** — `usage: { window, dollarLimit }` reads well. Rejected: `state.usage` and the `usage` table already mean the token tallies, so one word would name two totals.
