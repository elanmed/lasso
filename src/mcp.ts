import { type MCPClient } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport as StdioClientTransport } from "@ai-sdk/mcp/mcp-stdio";
import {
  tryCatchAsync,
  getMessageFromError,
  stringifyFencedBlocks,
  type Option,
} from "./utils.ts";
import {
  actions,
  getState,
  type MCPClients,
  type MCPToolSet,
  type MCPToolSets,
} from "./state.ts";
import { mcpDeps } from "./deps.ts";
import { type Mcp } from "./schemas.ts";
import { errorWithSpacing, print, successWithSpacing } from "./printing.ts";

async function createMcpClient(config: Mcp): Promise<Option<MCPClient>> {
  switch (config.type) {
    case "http":
    case "sse": {
      const headers = (() => {
        if (config.headers === undefined) return {};
        return { headers: config.headers };
      })();

      return tryCatchAsync(
        mcpDeps.createMCPClient({
          transport: {
            type: config.type,
            url: config.url,
            ...headers,
            protocolVersion: config.protocolVersion,
            redirect: "error",
          },
        }),
      );
    }
    case "stdio": {
      const args = (() => {
        if (config.args === undefined) return {};
        return { args: config.args };
      })();

      return tryCatchAsync(
        mcpDeps.createMCPClient({
          transport: new StdioClientTransport({
            command: config.command,
            ...args,
            stderr: "pipe",
          }),
        }),
      );
    }
    default: {
      config satisfies never;
      throw new Error("Unsupported MCP configuration");
    }
  }
}

async function getMcpClients() {
  const mcpClients: MCPClients = {};

  const serverEntries = Object.entries(getState().config.mcps);
  await Promise.all(
    serverEntries.map(async ([name, config]) => {
      const createMcpResult = await createMcpClient(config);
      if (createMcpResult.ok) {
        mcpClients[name] = createMcpResult.value;
      } else {
        actions.content.appendConfigWarningMessage(
          `Failed to start the ${name} mcp server, ignoring. Error: ${getMessageFromError(createMcpResult.error, { forceSingleLine: true })}`,
        );
      }
    }),
  );

  return mcpClients;
}

export async function initMcpState() {
  const state = getState();

  const previousCloseErrors = await state.mcp.close();
  for (const { clientName, error } of previousCloseErrors) {
    actions.content.appendConfigWarningMessage(
      `Failed to close the \`${clientName}\` mcp server while reloading, ignoring. Error: ${getMessageFromError(error, { forceSingleLine: true })}`,
    );
  }
  const clients = await getMcpClients();
  const toolSetEntries = await Promise.all(
    Object.entries(clients).map(async ([name, client]) => {
      const toolsResult = await tryCatchAsync(client.tools());
      if (!toolsResult.ok) {
        actions.content.appendConfigWarningMessage(
          `Failed to import the tools for the \`${name}\` mcp server, ignoring. Error: ${getMessageFromError(toolsResult.error, { forceSingleLine: true })}`,
        );
        return null;
      }
      return { name, toolSet: toolsResult.value };
    }),
  );
  const toolSets: MCPToolSets = {};
  for (const entry of toolSetEntries) {
    if (entry !== null) {
      toolSets[entry.name] = suffixToolNames(entry.name, entry.toolSet);
    }
  }
  actions.mcp.setClientsAndToolSets(clients, toolSets);
}

function suffixToolNames(serverName: string, toolSet: MCPToolSet): MCPToolSet {
  return Object.fromEntries(
    Object.entries(toolSet).map(([toolName, tool]) => [
      `${toolName}__${serverName}`,
      tool,
    ]),
  );
}

function getModelVisibleToolFields(toolSet: MCPToolSet) {
  return Object.fromEntries(
    Object.entries(toolSet).map(([name, tool]) => [
      name,
      { description: tool.description, inputSchema: tool.inputSchema },
    ]),
  );
}

export function getMcpStr() {
  const { clients, toolSets } = getState().mcp;

  return Object.keys(clients)
    .toSorted()
    .map((clientName) => {
      const heading = `### ${clientName}`;
      const toolsStr = stringifyFencedBlocks(
        getModelVisibleToolFields(toolSets[clientName] ?? {}),
        4,
      );
      if (toolsStr.length === 0) return heading;
      return `${heading}\n\n${toolsStr}`;
    })
    .join("\n\n");
}

export function printMcps() {
  if (Object.keys(getState().mcp.clients).length === 0) {
    errorWithSpacing(() => print.warning("No available MCP servers"));
    return;
  }

  const formatted = Object.entries(getState().mcp.clients).map(
    ([clientName, client]) => {
      const { serverInfo } = client;
      return `- ${clientName} (${serverInfo.name} v${serverInfo.version})`;
    },
  );

  successWithSpacing(() => {
    print.info("Available MCP servers:");
    for (const server of formatted) {
      print.plain(server);
    }
  });
}
