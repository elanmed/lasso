# File-backed channel storage contract

Type: grilling
Status: obsolete
Blocked by: 02

## Question

How should the shared channel be represented and updated in local files using the repository's existing lockfile utilities? Resolve the file layout and atomic read/write behavior needed for durable concurrent message access, including recovery from malformed or partial data.

## Answer

Obsolete. This ticket asked for a file layout and atomic read/write behaviour for a file-backed channel; messaging is now direct between **Sessions** over a shared SQLite database, whose own transactions and locking answer the concurrency question. The storage contract is recorded in [02](02-session-messaging-contract.md).
