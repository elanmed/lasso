# One storage module owns every statement, mail included

The mail, session and usage tables had three owners. Fifteen prepared statements lived in `mail.ts`, `sessions.ts` and `usage.ts`; each module re-implemented catch/print/null around its own statements; and `mail.ts` wrote `sessions.last_read_id`, a column of the table `sessions.ts` owns, so understanding Mail meant reading the registry too. `src/storage.ts` is now the only module that prepares a statement, knows the schema, or maps a row: `MailMessage`, `SessionRecord` and `UsageEntry` are its interface, and every function catches its own error, prints it once, and returns `value | null` for a read or `true | false` for an action. `getDatabase` and the schema are private. `mail.ts`, `sessions.ts` and `usage.ts` keep the decisions — seven-day retention, sent/received direction, the liveness window, the pricing window — and call records.

## Considered Options

- **One repository per concept** — `MailRepository`, `SessionRepository`, `UsageRepository`, each owning its own table's statements. Cleaner names, but `last_read_id` is read by Mail and written by the registry, so the concept that spans two tables either gets two owners again or a repository no table maps to.
- **Keep the statements in the domain modules and expose the connection** — what `db.ts` did. It hides the connection and not the data: every module still needs its own `tryCatch`, its own row mapping, and knowledge of the columns it does not own.
- **Return domain views from the seam, such as `SessionSummary` with `isAlive`** — liveness is a clock decision rather than a stored field, and `usage.ts` groups rows by model, so those stay in the domain modules over records.

## Consequences

The per-statement error tests collapse into one for reads and one for actions, row mapping is tested once instead of three times, and the two recipient encodings (parse in one place, stringify in another) are one encode/decode pair. Mail no longer writes the registry's table: the cursor write is `sessions.ts`'s `advanceMailCursor` over `storage.ts`'s `setLastReadMailId`. `usage.ts` joins the null contract — its read used to throw when the query failed. Storage owns the printing, so the domain modules no longer import `tryCatch` or `print`.
