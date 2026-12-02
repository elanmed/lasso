# The pid is the background process handle

A **Background process** had two identities. The supervisor minted a counter id (`"1"`, `"2"`, …) per process, and the same record already held the operating-system `pid`. The counter was the handle every process **Tool** accepted; the `pid` was invisible, used only to signal the process group. So a **Session** could learn that a child existed, and could not match it to anything it saw in `ps`, and the counter was a second id space a reader had to learn on top of the Session id.

The counter is gone. `pid` is the handle: `run_in_background` returns one, `read_process_output` and `stop_process` take one, `list_processes` shows one, and `launch_subagent` returns `{ pid, sessionId }`. The supervisor map is keyed by `pid`. `pid` is also the bash wrapper's pid, because every process is started through `/bin/bash -c` detached, and a signal to `-pid` reaches the whole group.

## Considered Options

- **Keep the counter and drop `pid`** — the counter is stable across restarts of a build, needs no OS knowledge, and cannot be reused. Rejected: it cannot be reserved, cannot be checked against `ps`, and left the two lists unable to talk about the same process.
- **Show both** — `id` for the tools, `pid` for humans. Rejected: two handles for one thing, and an **Agent** will pass the wrong one.
- **Keep `id` as a string of the `pid`** — no behaviour change, no argument change. Rejected: it is the same value under a name that lies about what it is.

## Consequences

There is one id space for processes, and it is the one the operating system already has, so an **Agent** that reads `list_processes` and a human who runs `ps` see the same number. The supervisor no longer keeps a counter, and nothing resets one on `stopAllProcesses`.

A stopped process stays in the map so `read_process_output` can answer with its exit code, which means a retained `pid` can be handed out again after the kernel wraps. The rule is in the spec: the launch wins, the old row is evicted and loses its exit code, and one warning line is printed. The odds are about one in 36,000 at realistic fork rates, so there is no retention cap.

`GLOSSARY.md`'s **Background process** entry gains the `pid` and loses "process id" as the handle. The spec is [`.scratch/list-subagents/spec.md`](../../.scratch/list-subagents/spec.md).
