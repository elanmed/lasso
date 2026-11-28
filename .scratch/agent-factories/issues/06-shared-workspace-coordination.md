# Shared-workspace coordination

Type: grilling
Status: resolved
Blocked by: 02, 03

## Question

How should concurrently running non-blocking subagents coordinate when they inherit the same working directory? Decide whether channel-based coordination alone is sufficient or whether the first implementation needs explicit safeguards against conflicting workspace changes.

## Answer

Coordination is entirely social: non-blocking subagents inherit the parent's working directory, there are no locks, no checkout isolation, and no per-file ownership.

Nothing enforces it, so the convention is written into every non-blocking subagent: `launch_subagent` prepends a standing instruction to the task — post intended file changes to the parent before making them, and read the inbox before touching a file another non-blocking subagent has announced. The parent is expected to give non-blocking subagents tasks that do not overlap, which is the real safeguard, but no mechanism checks that it does.

The accepted risk is two read-write non-blocking subagents editing the same file, producing a lost update that nothing detects. This is a deliberate v1 trade: the alternatives — git worktrees per non-blocking subagent merged afterwards, or a write lock over the workspace — are features in their own right rather than decisions to record here.
