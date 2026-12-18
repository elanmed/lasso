# A keypress cancels a pending ding

Type: task
Status: ready-for-agent
Blocked by: 01 (an idle ding sounds after a turn ends)

## Goal

A user already typing at the prompt never hears a chime a moment later: any keypress cancels a pending **Idle ding**.

## Behavior

- The cancel runs at the top of `initKeypress`'s `stdin.on("keypress")` listener in `src/commands.ts`, ahead of the keymap loop and the headless, recording and executing guards, so every key reaching lasso cancels — printable, enter, arrow, or a ctrl chord that runs no command.
- A cancel with nothing pending is a no-op.
- A keypress during a turn cannot arm or cancel anything; the turn's own arm still fires afterwards.

## Acceptance criteria

- A printable key typed inside the delay cancels the ding, including a key typed as part of a message that is never submitted.
- An arrow key and a ctrl chord that runs no command each cancel the ding.
- A keypress with no pending ding leaves the next turn's ding intact.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
- `src/ding.ts`
