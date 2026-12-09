# Test helpers live where they are used

`test-helpers.ts` has grown to 114 exports, and 47 of them are referenced by exactly one test file. A helper that one file uses is hidden from the reader of that file and adds a hop to every call, while the shared module grows into a pile nobody reads top to bottom.

The ask: a helper belongs in the test file that uses it, and `test-helpers.ts` holds only what more than one test file uses. `AGENTS.md` now states the rule; the tickets move the existing single-consumer helpers.
