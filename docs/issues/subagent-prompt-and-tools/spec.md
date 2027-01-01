# A Subagent's own system prompt, and no subagents of its own

## Problem Statement

A **Subagent** starts life with two things wrong. Its system prompt is the main session's: the **Harness** builds one prompt for every session, so a child is told how to answer a human, how to wait for **Mail** instead of polling, and which tools mail it — rules that describe its parent — and the subagent prompt that says what it actually is and what access it has arrives afterwards as a user message that opens by repeating the base prompt's heading. And a read-write **Subagent** is offered `launch_subagent`, so a delegated task can delegate further, with nothing in the design asking for it.

## Solution

A session with a parent session id is a **Subagent**, and the **Harness** builds its system prompt from the subagent prompt instead of the main one: its access scope, its parent session id, and the Tools it actually has, followed by the same **Context** and skill descriptions every session gets. The task travels on stdin alone and becomes the first user message. `launch_subagent` and `list_subagents` are withheld from any session with a parent, so a **Subagent** cannot have subagents.

## User Stories

1. As a **Subagent**, I want a system prompt that describes my role and access scope, so that I am not told I am a terminal assistant talking to a human.
2. As a **Subagent**, I want the parent-session mail rules and not the main session's, so that I do not read instructions about waiting for mail that only apply to my parent.
3. As a **Subagent**, I want the base prompt heading to appear once, so that my instructions do not look like two prompts stacked.
4. As a **Subagent**, I want my task to arrive as the user message it is, so that I can tell instructions from the work.
5. As a **Subagent**, I want the **Context** files and skill descriptions every session gets, so that I know the repo's conventions.
6. As a read-only **Subagent**, I want the read-only prompt and the smaller tool set, exactly as today.
7. As a parent **Session**, I want a **Subagent** to be unable to launch subagents, so that delegation is a tree one level deep and no lost grandchild outlives a stopped child.
8. As a parent **Session**, I want a **Subagent** not to be offered a tool that could only ever list an empty set, so that its prompt carries no tool it cannot use.
9. As a user, I want the main session's tools, prompt and mail behaviour untouched, so that only subagents change.

## Implementation Decisions

- **A session with a parent session id is a Subagent.** That one fact decides both its prompt and its tools; there is no separate flag to keep in step with the parent session id.
- **The system prompt is chosen where the system prompt is built.** The function that composes system content for a session returns the subagent prompt when the session has a parent and the main prompt otherwise, each followed by the same **Context** string and skill descriptions.
- **The subagent prompt is prompt text only.** It no longer takes a task, and no longer opens with the base prompt heading; its sections are role and access scope, **Mail**, web search, **MCP** servers, and the bash file instructions it already had (with the write instructions only when read-write).
- **The task is the first user message.** stdin carries the task alone, which the headless entry point already turns into the session's first user message; `LASSO_TASK` stays set as it is.
- **Two Tools are withheld from a session with a parent**: `launch_subagent` and `list_subagents`, whichever access scope it has. Everything else a session is offered today, it is offered still.
- **A read-only Subagent is unchanged** in what it is offered, since neither tool was ever in the read-only set.
- **Nothing else changes**: not the read-only refusal, not the **Mail** contract, not the main session's prompt, not **Subagent** idle exit or reporting.

## Testing Decisions

Tests assert the composed system prompt text and the offered tool names for a session with a parent and for one without, plus the first user message the headless entry point puts into the **Conversation**.

- The prompt suite asserts the text a subagent session gets: subagent role line for each access scope, subagent mail rules with the parent session id, no main-session mail rules, one base heading, and the **Context** and skill strings appended.
- The same suite asserts the main session's prompt is unchanged.
- The headless suite asserts a stdin task becomes the first user message and that the subagent prompt does not contain the task.
- The tool-set suite asserts a session with a parent is offered neither `launch_subagent` nor `list_subagents`, in both access scopes, and that a session without a parent still is.

## Out of Scope

- Forked starting context for a **Subagent** (seeding a child from its parent's **Conversation**).
- A general per-subagent tool allowlist, or any tool selection beyond withholding the two subagent tools.
- Structured subagent results, `wait`, or a `reply` schema.
- Subagent model restriction, idle exit, reporting, or the **Mail** contract.
- Any change to the main session's prompt, tools, or system content.

## Further Notes

Item 2 of `harness-comparison-lasso-vs-pi.md`, narrowed deliberately: the comparison raised forked context, a real tool allowlist and a subagent prompt, and only the last is taken here plus the removal of recursion. Where this differs from pi: pi gives each subagent its own model, location and tools allowlist; here a **Subagent** is still a child process with an access scope, and the withheld tools are the whole of its difference in tool set.
