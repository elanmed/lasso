# Headless Lasso invocation contract

Type: grilling
Status: resolved

## Question

What contract should a non-blocking subagent use to run headless Lasso for its assigned work, including task input, session continuity, completion signaling, and final output? The agreed direction is a separate Lasso session for each triggered task, with task input on stdin and normal Lasso configuration.

## Answer

A non-blocking subagent is one long-lived headless Lasso process, not a bash watcher script plus one-shot sessions: it starts with `--headless --wait-for-messages`, takes its task on stdin, uses standard Lasso configuration, exchanges messages with other sessions while idle, and exits when the main Agent stops it or the parent exits.

Polling for external events (Jenkins in the example) is not Lasso's job; whatever detects an event posts a message. The headless CLI contract is recorded in [08](08-headless-cli-contract.md).

Earlier in this effort the non-blocking subagent was resolved as a bash watcher that launched one-shot Lasso sessions per task; this answer supersedes that, because a one-shot session never idles at a prompt and so could never read its inbox.
