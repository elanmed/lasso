import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { Mcp } from "./schemas.ts";
import { getMcpStr, initMcpState, printMcps } from "./mcp.ts";
import { actions, getState } from "./state.ts";
import {
  setupTestContext,
  mockStdoutWrites,
  BLUE,
  RESET,
  makeFakeMcpClient,
  makeFakeMcpToolSet,
  mockMcpClients,
  setMcpClients,
  testFs,
  YELLOW,
} from "./test-helpers.ts";

function setMcps(...names: string[]) {
  const mcps: Record<string, Mcp> = {};
  for (const name of names) {
    mcps[name] = { type: "http", url: "not-a-url" };
  }
  actions.config.setMcps(mcps);
}

describe("mcp", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("sets clients and tool sets", () => {
    const firstClient = makeFakeMcpClient();
    const secondClient = makeFakeMcpClient();
    const clients = { first: firstClient, second: secondClient };
    const toolSets = makeFakeMcpToolSet({});

    setMcpClients({ clients, toolSets });

    assert.strictEqual(getState().mcp.clients, clients);
    assert.strictEqual(getState().mcp.toolSets, toolSets);
  });

  describe("getMcpStr", () => {
    it("renders every server with its tools in name order", () => {
      setMcpClients({
        clients: { zulu: makeFakeMcpClient(), alpha: makeFakeMcpClient() },
        toolSets: {
          zulu: makeFakeMcpToolSet({
            zulu_tool: {
              description: "does the last thing",
              inputSchema: { type: "object" },
            },
          }),
          alpha: makeFakeMcpToolSet({
            alpha_tool: {
              description: "does the first thing",
              inputSchema: { type: "object" },
            },
          }),
        },
      });

      assert.strictEqual(
        getMcpStr(),
        `### alpha

#### alpha_tool
\`\`\`json
{
  "description": "does the first thing",
  "inputSchema": {
    "type": "object"
  }
}
\`\`\`

### zulu

#### zulu_tool
\`\`\`json
{
  "description": "does the last thing",
  "inputSchema": {
    "type": "object"
  }
}
\`\`\``,
      );
    });

    it("renders a server whose tools did not load as a bare heading", () => {
      setMcpClients({ clients: { first: makeFakeMcpClient() } });

      assert.strictEqual(getMcpStr(), "### first");
    });
  });

  describe("initMcpState", () => {
    it("closes existing clients and resets MCP state", async () => {
      const closeFirst = mock.fn(() => undefined);
      const closeSecond = mock.fn(() => undefined);
      const firstClient = makeFakeMcpClient({ close: closeFirst });
      const secondClient = makeFakeMcpClient({ close: closeSecond });
      setMcpClients({ clients: { first: firstClient, second: secondClient } });

      await initMcpState();

      assert.equal(closeFirst.mock.callCount(), 1);
      assert.equal(closeSecond.mock.callCount(), 1);
      assert.deepStrictEqual(getState().mcp.clients, {});
      assert.deepStrictEqual(getState().mcp.toolSets, {});
    });

    it("ignores MCP clients that fail during initialization", async () => {
      mockMcpClients(new Error("connection refused"));
      setMcps("first", "second");

      await initMcpState();

      assert.deepStrictEqual(getState().mcp.clients, {});
      assert.deepStrictEqual(getState().mcp.toolSets, {});
    });

    it("ignores stdio MCP clients that fail during initialization", async () => {
      mockMcpClients(new Error("connection refused"));
      actions.config.setMcps({
        first: { type: "stdio", command: "mcp-server" },
      });

      await initMcpState();

      assert.deepStrictEqual(getState().mcp.clients, {});
      assert.deepStrictEqual(getState().mcp.toolSets, {});
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to start the first mcp server, ignoring. Error: connection refused",
      ]);
    });

    it("records a config warning when a client close() call fails while reloading", async () => {
      const closeError = new Error("close boom");
      const firstClient = makeFakeMcpClient({
        close: () => Promise.reject(closeError),
      });
      mockMcpClients(firstClient);
      setMcps("first");
      actions.mcp.setClientsAndToolSets({ first: firstClient }, {});

      await initMcpState();

      assert.deepStrictEqual(getState().content.configWarningMessages, [
        `Failed to close the \`first\` mcp server while reloading, ignoring. Error: close boom`,
      ]);
    });

    it("keeps all clients when one client's tools() call fails", async () => {
      const closeFirst = mock.fn(() => undefined);
      const closeSecond = mock.fn(() => undefined);
      const firstClient = makeFakeMcpClient({
        tools: () => Promise.reject(new Error("boom")),
        close: closeFirst,
      });
      const secondClient = makeFakeMcpClient({ close: closeSecond });
      mockMcpClients(firstClient, secondClient);
      setMcps("first", "second");

      await initMcpState();

      assert.deepStrictEqual(getState().mcp.clients, {
        first: firstClient,
        second: secondClient,
      });
      assert.deepStrictEqual(getState().mcp.toolSets, { second: {} });
      await getState().mcp.close();
      assert.equal(closeFirst.mock.callCount(), 1);
      assert.equal(closeSecond.mock.callCount(), 1);
    });

    it("suffixes every tool name with its server", async () => {
      const firstClient = makeFakeMcpClient({
        tools: () =>
          Promise.resolve(makeFakeMcpToolSet({ search: "searches first" })),
      });
      const secondClient = makeFakeMcpClient({
        tools: () =>
          Promise.resolve(makeFakeMcpToolSet({ search: "searches second" })),
      });
      mockMcpClients(firstClient, secondClient);
      setMcps("first", "second");

      await initMcpState();

      assert.deepStrictEqual(getState().mcp.toolSets, {
        first: { search__first: "searches first" },
        second: { search__second: "searches second" },
      });
    });

    it("suffixes a tool that shadows a builtin tool name", async () => {
      const client = makeFakeMcpClient({
        tools: () =>
          Promise.resolve(makeFakeMcpToolSet({ bash: "runs shell" })),
      });
      mockMcpClients(client);
      setMcps("server");

      await initMcpState();

      assert.deepStrictEqual(getState().mcp.toolSets, {
        server: { bash__server: "runs shell" },
      });
    });

    it("keeps the tools of clients whose tools() call succeeds", async () => {
      const tools = makeFakeMcpToolSet({
        greet: { description: "says hello" },
      });
      const firstClient = makeFakeMcpClient({
        tools: () => Promise.reject(new Error("boom")),
      });
      const secondClient = makeFakeMcpClient({
        tools: () => Promise.resolve(tools),
      });
      mockMcpClients(firstClient, secondClient);
      setMcps("first", "second");

      await initMcpState();

      assert.deepStrictEqual(getState().mcp.toolSets, {
        second: { greet__second: { description: "says hello" } },
      });
    });
  });
});

describe("printMcps", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  let getWrites: () => string[];

  beforeEach(() => {
    setupTestContext();
    getWrites = mockStdoutWrites();
  });

  describe("printMcps", () => {
    beforeEach(() => {
      actions.resetState();
      actions.terminal.resetStdout();
    });

    it("prints available MCP servers", () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient(),
          second: makeFakeMcpClient(),
        },
      });

      printMcps();

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Available MCP servers:${RESET}\n`,
        "- first (fake-server v0.0.0)\n",
        "- second (fake-server v0.0.0)\n",
        "\n",
      ]);
    });

    it("prints server name and version when available", () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            serverInfo: { name: "my-server", version: "1.2.3" },
          }),
          second: makeFakeMcpClient({
            serverInfo: { name: "other-server", version: "0.1.0" },
            instructions: "Instructions line 1.\nInstructions line 2.",
          }),
        },
      });

      printMcps();

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${BLUE}Available MCP servers:${RESET}\n`,
        "- first (my-server v1.2.3)\n",
        "- second (other-server v0.1.0)\n",
        "\n",
      ]);
    });

    it("prints that there are no available MCP servers when clients map is empty", () => {
      printMcps();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available MCP servers${RESET}\n`,
        "\n",
      ]);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("surrounds the message with blank lines when isTyped is false", () => {
      printMcps();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available MCP servers${RESET}\n`,
        "\n",
      ]);
    });

    it("adds spacing when streaming", () => {
      actions.abortControllers.setApiStream(new AbortController());
      printMcps();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ No available MCP servers${RESET}\n`,
        "\n",
      ]);
    });
  });
});
