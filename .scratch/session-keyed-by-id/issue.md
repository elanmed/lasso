# Key a session by its id, and make `/resume` a `/fork`

A **Session** answers to two handles: a session id, which **Mail**, the **Session registry**, `/sessions`, subagents and background processes all use, and a start date, which is the primary key of the stored **Conversation** and therefore the thing `/resume`, `/history` and every printed hint speak in. The date was picked because a timestamp is unique and a cheap lookup key; the cost is a second handle that disagrees with the first, a database joined on a number, and an argument no one wants to type.

`/resume` compounds it. It moves the process onto another **Session**'s identity, so revisiting an old conversation means continuing it — there is no way to branch off an earlier point and leave the original alone.

The ask: make the id the only key, and make continuing an earlier conversation a copy — `/fork` — so branching is free.
