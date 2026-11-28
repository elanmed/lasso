# File-backed channel storage contract

Type: grilling
Status: obsolete
Blocked by: 02

## Question

How should the shared channel be represented and updated in local files using the repository's existing lockfile utilities? Resolve the file layout and atomic read/write behavior needed for durable concurrent mail access, including recovery from malformed or partial data.

## Answer

Obsolete. This ticket asked for a file layout and atomic read/write behaviour for a file-backed channel; mail is now direct between **Sessions** over a shared SQLite database, whose own transactions and locking answer the concurrency question. The storage contract is recorded in [02](02-mail-contract.md).
