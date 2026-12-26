# lasso

This is a Node.js project. Only Node.js APIs should be used. Use `node` for running and testing, and `pnpm` as the package manager.

Do not create any commits unless explicitly told to do so.

## Development

After every change, run linting, types, tests, and formatting with `./agent-pnpm-run.sh`. The agent runner can hide output from commands that exit nonzero; this wrapper captures both output streams, prints the real exit status, and keeps the diagnostics visible:

```
./agent-pnpm-run.sh lint
./agent-pnpm-run.sh types
./agent-pnpm-run.sh test
./agent-pnpm-run.sh format
```

Or all at once:

```
./agent-pnpm-run.sh ci
```

`test-counts` fails when a test file declares more `it(...)` blocks than `node --test` actually runs, which is how a silently truncated suite (a run that exits 0 part-way through a file) gets caught. `scripts/test-count-baseline.json` records the gaps that predate the check.

Use `./agent-pnpm-run.sh <script> [args...]` instead of calling `pnpm run` directly.

## Line counts

The README states approximate source and test line counts. Run `./agent-pnpm-run.sh cloc` after code changes; if either number has moved past the nearest-100 boundary (round the new count to the nearest hundred and compare with the README), update the README figures.

## Guidelines

- The repo is pre-1.0: change names and shapes outright — take no compatibility shims or aliases
- After every turn, look for test helpers that more than one test file uses and extract them into test-helpers.ts; a helper only one test file uses belongs in that file, not in test-helpers.ts
- Don't add comments unless explicitly told
- When you would create a new file to break a cyclic import chain, first check whether an existing small/leaf module fits, even if the name is a stretch. Only create a new file if no reasonable existing module works
- When moving a function between files, always move its tests to the new file's test file too
- When changing a function's callers, inspect the function and its other call sites; reconsider its name, argument requirements, types, and contract, and update the API when warranted
- Minimize diffs — only change what's necessary
- All changes must have test coverage
- For sequential mocks, prefer array-based mock helpers over manual callCount tracking; avoid call-count assertions unless call count itself is behavior under test
- Prefer `assert.deepStrictEqual` over multiple individual field assertions — check the whole object in one call
- Never write `as unknown as ...` casts inline in tests — when a fake value must satisfy a broad interface type, add a helper in `test-helpers.ts` that performs the cast once and use that helper in the test
- Never use `content: result.content` in deepStrictEqual assertions — it's a tautology. Inline the actual expected value
- Inline numbers and strings in test expectations instead of interpolating them from variables or computing them at runtime — the expected value should be written out literally
- It is fine to interpolate shared ANSI escape sequence constants (e.g. `BLUE`, `UP_1`, `CR`) in test expectations instead of writing the escapes out literally
- Never use `assert.ok(result.includes(...))` — assert on the whole string with `assert.equal` or `assert.strictEqual`
- Only use `===` and `!==`; never use `==`, `!=`, or truthy/falsy coercions like `if (obj)` or `if (!obj)`. Use `!` only on boolean expressions
- Functions that touch the database catch their errors, print them, and return `value | null` when they produce a value or `true | false` when they perform an action
- Avoid optional parameters with defaults; make arguments required and let callers pass the value, so no function reads hidden state a caller could have supplied
- Never inline object or tuple types in array annotations — name the element or tuple type (e.g. `TokenOrigin`, then `TokenOrigin[]`), but do not add a separate alias for the array itself
- For string assertions with newlines: use template literals when the string contains any newline that is not a single trailing one. If it's just a single trailing newline, use `"...\n"` instead
- For fs, import `fsDeps` directly from `deps.ts`. In tests, use `setupTestContext()` from `test-helpers.ts` to mock all fs methods, `processDeps.env`, `processDeps.argv`, `processDeps.stdout` and `processDeps.stderr` globally. Use `testFs._files` / `testFs._dirs` / `testFs._globResults` to set up fixture state. Import `testFs` and `setupTestContext` from `./test-helpers.ts`.
- `processDeps.env.get` and `processDeps.stdout.write` are also in `deps.ts` and mocked by `setupTestContext()`. Use `testProcessEnv._set(key, value)` for env vars and `testProcessArgv._set(argv)` for argv. Override `processDeps.stdout.write` with an additional `mock.method(processDeps.stdout, "write", ...)` if you need to capture output.
- Pure utility functions do not need deps — import and call them directly in tests.

### fs mocking example

Production code:

```ts
import { fsDeps } from "./deps.ts";

export function readConfig() {
  if (fsDeps.existsSync("config.json") === false) return null;
  return JSON.parse(fsDeps.readFileSync("config.json").toString());
}
```

Test code:

```ts
import { testFs, setupTestContext } from "./test-helpers.ts";

describe("readConfig", () => {
  beforeEach(() => {
    setupTestContext();
  });

  it("returns config when file exists", () => {
    testFs._files.set("config.json", '{"key": "value"}');
    const result = readConfig();
    assert.deepStrictEqual(result, { key: "value" });
  });

  it("returns null when file does not exist", () => {
    const result = readConfig();
    assert.strictEqual(result, null);
  });
});
```

### mocking other built-ins

Use `mock.method` from `node:test` — pass the module and method name with a replacement function. Restore is automatic between tests.

```ts
import { mock } from "node:test";
import crypto from "node:crypto";

beforeEach(() => {
  mock.method(crypto, "randomUUID", () => "test-uuid");
});
```

## Agent skills

### Issue tracker

Issues and specs are tracked as markdown files under `docs/issues/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
