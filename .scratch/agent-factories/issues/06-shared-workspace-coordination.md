# Shared-workspace coordination

Type: grilling
Status: resolved
Blocked by: 02, 03

## Question

How should concurrently running Workers coordinate when they inherit the same working directory? Decide whether channel-based coordination alone is sufficient or whether the first implementation needs explicit safeguards against conflicting workspace changes.

## Answer

Coordination is entirely social: Workers inherit the parent's working directory, there are no locks, no checkout isolation, and no per-file ownership.

Nothing enforces it, so the convention is written into every worker: `launch_worker` prepends a standing instruction to the task — post intended file changes to the parent before making them, and read the inbox before touching a file another worker has announced. The parent is expected to give Workers tasks that do not overlap, which is the real safeguard, but no mechanism checks that it does.

The accepted risk is two read-write Workers editing the same file, producing a lost update that nothing detects. This is a deliberate v1 trade: the alternatives — git worktrees per Worker merged afterwards, or a write lock over the workspace — are features in their own right rather than decisions to record here.
