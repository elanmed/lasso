# Edit on type opens the editor on any printable keypress

Type: task
Status: ready-for-agent
Blocked by: split-editor-stdin 01

## Goal

With `editOnType` on, a printable keypress at the message prompt opens the editor instead of going to readline, and the character that opened it seeds the draft. With it off, nothing changes.

## Behavior

- `schemas.ts` gains an `editOnType` boolean in the three places a config key lives: optional in `ConfigSchema`, required in `DefaultedConfigSchema`, `false` in `defaultConfig`. `config.ts` resolves it through `layers.getOrDefault`, `state.ts` seeds it from `defaultConfig` like the other booleans, and the CLI flag is derived for free.
- `initKeypress` consults the setting in the branch that already opens the editor while the agent streams, so a printable keypress opens the editor in the same way and with the same `clearReadlineLine`. The initializing branch above it is untouched, as are the keymap loops, which keep resolving first.
- No printing change: `printPromptFence` and `rl.question` are left alone, so `-- Input --` and the prefix still appear, and a returned draft still echoes through the existing path.
- `README.md` documents the option in the config table, the example `settings.yaml`, and the feature list bullet that currently says typing opens the editor only while readline is busy or while lasso initializes.

## Acceptance criteria

- With `editOnType` on and a question pending, a printable keypress spawns the editor once and the temp file it is given starts with the character that was pressed.
- With `editOnType` off and a question pending, a printable keypress writes to readline and spawns nothing.
- While initializing, a printable keypress behaves exactly as it does today, whichever way the flag is set.
- A printable keypress while the exit confirmation is pending still reaches readline rather than opening the editor, whichever way the flag is set.
- A keypress that matches a keymap still runs that command with the flag on.
- `editOnType` is `false` by default, `true` from either settings file, `true` from `--editOnType true`, with a local file beating a global one.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/schemas.ts`
- `src/schemas.test.ts`
- `src/config.ts`
- `src/config.test.ts`
- `src/state.ts`
- `src/state.test.ts`
- `src/commands.ts`
- `src/commands.test.ts`
- `src/test-helpers.ts`
- `README.md`
