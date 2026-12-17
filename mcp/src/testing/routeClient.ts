import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

/**
 * Helpers for exercising Route through the MCP protocol, the same way an
 * external agent does.
 *
 * By default the server runs inside this process, so no separate server has
 * to be started. Pass a URL to test a running server instead, for example
 * http://localhost:3005 or https://route-qu7b.onrender.com.
 */

export interface RouteConnection {
  client: Client;
  /** A short description of what is being tested. */
  target: string;
  close(): Promise<void>;
}

export async function connectRoute(remoteUrl?: string): Promise<RouteConnection> {
  const client = new Client({ name: "route-test-client", version: "0.1.0" });

  if (remoteUrl) {
    await client.connect(new StreamableHTTPClientTransport(new URL(remoteUrl)));
    return { client, target: remoteUrl, close: () => client.close() };
  }

  process.env.AWS_REGION ??= "us-east-1";
  const { createMcpServer } = await import("../server/mcpServer.js");
  const server = createMcpServer();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  return {
    client,
    target: "in-process server",
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

export interface ToolOutput {
  isError: boolean;
  /** The raw text Route returned. */
  text: string;
  /** The text parsed as JSON, when it is JSON. */
  json?: any;
}

/** Call a tool and return its text, parsed JSON and error flag. */
export async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolOutput> {
  try {
    const result = await client.callTool({ name, arguments: args });
    const blocks = (result.content ?? []) as Array<{ type: string; text?: string }>;
    const text = blocks.find((block) => block.type === "text")?.text ?? "";

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }

    return { isError: result.isError === true, text, json };
  } catch (error) {
    // Argument validation failures can surface as protocol errors.
    return {
      isError: true,
      text: error instanceof Error ? error.message : String(error),
    };
  }
}
