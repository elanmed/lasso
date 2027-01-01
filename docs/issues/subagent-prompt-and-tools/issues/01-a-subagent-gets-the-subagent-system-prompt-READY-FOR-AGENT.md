# 01: A Subagent gets the subagent system prompt

**What to build:** A session with a parent session id is sent the subagent prompt, not the main agent prompt, as its system prompt, followed by the same **Context** and skill descriptions every session gets. The subagent prompt describes the role and access scope, **Mail**, web search, **MCP** servers and the bash file instructions, opens with the base prompt heading once, and no longer embeds the task; the task arrives on stdin alone and becomes the session's first user message. The main session's system prompt is unchanged.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A session with a parent session id gets the subagent prompt plus **Context** and skills as its system prompt
- [ ] The subagent prompt contains the read-only role line for a read-only session and the read-write role line otherwise
- [ ] The subagent prompt states the parent session id and the subagent mail rules, and not the main session's mail rules
- [ ] The subagent prompt contains the base prompt heading once
- [ ] A stdin task becomes the first user message of the session, and the subagent prompt does not contain the task
- [ ] A session without a parent gets the same system prompt it got before
- [ ] `LASSO_TASK` is still set on the subagent process as it is today
