# Support passing any config value as a CLI arg

I want to support passing any config value as a cli arg.

Today the only way to run one session differently is to edit a YAML file and undo the edit afterwards: `reasoning`, `keymaps`, `messageQueueDelimiter`, `usageLimit`, an extra MCP server. Only `--model`, `--mode` and `--read-only` exist, and `--model` doesn't even do what it says in interactive mode.

The ask: every config key should be settable from argv, with no second list to keep in sync with the schema.
