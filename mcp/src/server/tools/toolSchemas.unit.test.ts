import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

process.env.AWS_REGION ??= "us-east-1";
const { createMcpServer } = await import("../mcpServer.js");

/**
 * Some MCP clients convert tool schemas into stricter formats and reject
 * the whole tool when they meet something unsupported. Gemini, for
 * example, accepts only a few string `format` values, and a schema with
 * `"format": "uri"` fails with INVALID_ARGUMENT. Keeping `format` out of
 * every advertised schema keeps all tools usable from those clients.
 */
function findKeys(node: unknown, key: string, path = "$"): string[] {
  if (Array.isArray(node)) return node.flatMap((v, i) => findKeys(v, key, `${path}[${i}]`));
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([k, v]) =>
      k === key ? [`${path}.${k}`, ...findKeys(v, key, `${path}.${k}`)] : findKeys(v, key, `${path}.${k}`),
    );
  }
  return [];
}

describe("advertised tool schemas", async () => {
  const server = createMcpServer();
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "schema-test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();

  it("lists the expected tools", () => {
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      ["get_opportunity", "get_saved_opportunities", "health_check", "prepare_opportunity", "save_opportunity", "search_opportunities"],
    );
  });

  for (const tool of tools) {
    it(`${tool.name} has no string "format" in its input schema`, () => {
      assert.deepEqual(findKeys(tool.inputSchema, "format"), []);
    });
  }

  it("prepare_opportunity exposes an optional sourceContent mode", () => {
    const tool = tools.find((t) => t.name === "prepare_opportunity")!;
    const props = tool.inputSchema.properties as Record<string, any>;

    assert.deepEqual(props.sourceContent.enum, ["none", "excerpt", "full"]);
    assert.ok(!(tool.inputSchema.required ?? []).includes("sourceContent"));
  });

  it("url tools still require a url", () => {
    for (const name of ["get_opportunity", "save_opportunity", "prepare_opportunity"]) {
      const tool = tools.find((t) => t.name === name)!;
      assert.ok((tool.inputSchema.required ?? []).includes("url"), name);
    }
  });
});
