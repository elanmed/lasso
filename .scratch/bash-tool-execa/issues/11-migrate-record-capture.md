# Migrate the record capture

Type: task
Status: ready-for-agent
Blocked by: 01, 08

## Goal

The `sox` recorder spawns through `execa` while keeping its three properties: the audio bytes, a readiness event, and a SIGINT stop that also arrives on abort.

## Behavior

- `src/commands.ts:1288-1316` becomes `const subprocess = execa("sox", [ …same arguments… ], { stdio: ["ignore", "pipe", "ignore"], buffer: false, reject: false })`.
- `buffer: false` is what keeps the bytes ours: `subprocess.stdout.on("data", (chunk: Buffer) => outputChunks.push(chunk))` is attached synchronously in the same tick, before execa's own resume on the next tick, so nothing is dropped.
- `reject: false` keeps a SIGINT-stopped `sox` from becoming an unhandled rejection; the promise resolving is `recordingFinished`, which settles on close, the moment `once(process, "close")` fires today.
- Readiness stays an event: `recordingReady = once(subprocess.nodeChildProcess, "spawn")` — the documented escape hatch, and the second place it is used.
- The abort listener and `stop` keep sending SIGINT explicitly (`subprocess.kill("SIGINT")`) rather than using `cancelSignal`, because execa's cancel signal is SIGTERM and `sox` has to finish writing the wav.

## Acceptance criteria

- The recorded chunk bytes equal the fixture's audio, in order.
- `recordingReady` resolves after spawn and before any `data` event.
- `stop()` sends SIGINT; aborting the record controller does the same and the promise settles without throwing.
- The recorded options are `{ stdio: ["ignore", "pipe", "ignore"], buffer: false, reject: false }`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
