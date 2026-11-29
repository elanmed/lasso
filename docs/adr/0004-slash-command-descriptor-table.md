# The slash command descriptor table owns the built-in command list

A built-in slash command was enumerated four times — the `builtinSlashCommands` name array, the resolver switch, the keymap switch, and the `printUsageIfArgs` check repeated in every arm — so adding one meant four edits and four places to drift. One record keyed by command name now holds `onTyped`, an optional `onKeypress` and an optional `takesArgs`, and that record is the source of truth: `BuiltinSlashCommand` is `keyof typeof` the record and the name list is derived from it.

## Considered Options

- **Keep `builtinSlashCommands` and write the record as `satisfies Record<BuiltinSlashCommand, Descriptor>`** — drift becomes a compile error rather than silence, but adding a command is still two edits in two places, which is the cost this change exists to remove.
- **A separate `src/slash-commands.ts`** — every helper the arms call (`openWithPager`, `pageEditStr`, `pageHistory`, `reload`) is defined in `commands.ts`, so the table would either drag them along or import back from `commands.ts` and create a cycle.

## Consequences

Declaration order in the record is the order `/commands` prints, so it is pinned by tests rather than chosen freely. `takesArgs` is written only on `resume`, the one command that accepts arguments; its absence means arguments are a usage error, which the dispatcher enforces before `onTyped` is called. The two handler names say how the command was invoked: `onTyped` arrives as `/command` at the prompt and can return input, `onKeypress` fires from a configured key binding and acts in place.
