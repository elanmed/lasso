# Lasso

Lasso is a terminal-based agent harness that connects a user to an AI model and supporting tools.

## Participants

**Agent**:
The AI model Lasso runs to respond to the user; it receives instructions and can invoke available **Tools**.

**Harness**:
The software around an **Agent** that connects it to the user and supplies instructions and tool access. Lasso is the harness.

## Sessions and conversation history

**Session**:
One run of Lasso, identified by a session ID. A live session appears in the **Session registry** with its working directory, start time, parent, and last heartbeat, counts as gone once it stops heartbeating, and persists its **Conversation** and **Transcript** so a later **Session** can resume from them.
_Avoid_: Process, instance

**Session registry**:
The machine-wide record of live **Sessions**, holding each one's working directory, start time, parent, process ID, last heartbeat, and **Mail** read position. A session counts as gone once its last heartbeat is more than 60 seconds old. It is how one **Session** finds another to send **Mail** to, or to delegate to.
_Avoid_: Process table, session store

**Resume**:
Starting a new **Session** seeded with a prior **Session**'s **Conversation**, **Transcript**, and summaries; the new session has its own session ID.
_Avoid_: Restore, reopen

**Conversation**:
The active model-facing message history for a **Session**, including tool calls and results; older messages may be compacted into summaries.

**Transcript**:
A chronological, timestamped record of user inputs and assistant replies, kept for reviewing chat history; it omits tool interactions from the model's conversation context.

**Compaction**:
A process used near the context-window limit to summarize older **Conversation** messages with a separate LLM call while keeping recent messages.

## User input and control

**Reload**:
Re-reading configuration and **Context** into the running process without replacing the **Session**.
_Avoid_: Restart, refresh

**Slash command**:
A user-triggered instruction prefixed with `/`; it resolves to a built-in action, custom prompt, or **Skill**.

**Steering**:
An active-turn control triggered through its keymap that interrupts the current model call and starts another using the editor's current draft.

**Message queue**:
A sequence of user messages entered together and separated by a configured delimiter; Lasso sends them one per assistant turn without prompting between them.

**Transcription**:
The process of converting a user's recorded audio into text for use as input; distinct from a **Transcript**, which records the conversation.

## Agent guidance

**Context**:
Background guidance the agent receives automatically. Guidance scoped to a nested directory is exposed as a **Skill** instead.

**Skill**:
Focused agent guidance the agent can load when relevant. Some directory-scoped **Context** is exposed this way rather than included automatically.

## Agent capabilities and integrations

**Tool**:
A capability the model can invoke during a response to perform an action or retrieve information.

**Subagent**:
A separate **Agent** run for delegated work, with a defined task and access scope, launched by a parent **Session** and recorded with that parent's ID. A blocking subagent's **Tool** call waits for its result, and several may run in parallel; a non-blocking subagent returns immediately from its launch, outlives its first turn by waiting for messages, and reports back by messaging.
_Avoid_: Worker

**MCP server**:
An external service or process Lasso connects to through MCP, providing tools and resources that Lasso makes available to the agent.

**Resource**:
A piece of information exposed by an **MCP server** for the agent to discover and read, rather than an action to execute.

## Coordination between sessions

**Mail**:
A note from one **Session** to one or more **Sessions**, addressed by session ID, stamped with its sender and written to the shared database; distinct from the messages inside a **Conversation**. An idle recipient collects the mail it has not read as a single turn, its read position advances only once delivery succeeds, and mail older than 7 days is discarded.
_Avoid_: Notification, channel, DM

**Usage limits**

**Usage limit**:
A configured dollar cap over a rolling time window, calculated from token usage and per-model pricing; usage from concurrent sessions contributes to the same total.
