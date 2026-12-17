/**
 * Call Route's tools from the command line and see the full output.
 *
 * Examples (run from the project folder):
 *
 *   npm run try -- tools
 *   npm run try -- health
 *   npm run try -- search "frontend" --type job --limit 5
 *   npm run try -- get https://codegeist2026.devpost.com/
 *   npm run try -- prepare https://codegeist2026.devpost.com/ --source full
 *   npm run try -- prepare <url> --source full --out prepare.json
 *   npm run try -- call search_opportunities '{"type":"grant","limit":3}'
 *
 * By default Route runs inside this process. To test a running server, add
 * --remote <url> (or set MCP_URL), for example:
 *
 *   npm run try -- health --remote https://route-qu7b.onrender.com
 */

import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { callTool, connectRoute, type ToolOutput } from "./testing/routeClient.js";

const USAGE = `Usage: npm run try -- <command> [arguments] [options]

Commands
  tools                       List the tools and their arguments
  health                      Call health_check
  search [keywords]           Call search_opportunities
  get <url>                   Call get_opportunity
  prepare <url>               Call prepare_opportunity
  call <tool> [json]          Call any tool with a JSON arguments object

Options
  --remote <url>              Test a running server instead of running Route here
                              (default: the MCP_URL environment variable, if set)
  --type <job|hackathon|grant|all>   search: opportunity type
  --limit <n>                 search: results per type
  --location <text>           search: location filter
  --remote-only               search: remote opportunities only
  --source <none|excerpt|full>       prepare: how much page text to return
  --out <file>                Also write the full output to a file
  --raw                       Print the text exactly as Route returned it
`;

function summarize(command: string, output: ToolOutput): string | undefined {
  const json = output.json;
  if (!json || typeof json !== "object") return undefined;

  if (Array.isArray(json.sourceContent)) {
    const pages = json.sourceContent as Array<{ truncated?: boolean }>;
    const cut = pages.filter((p) => p.truncated).length;
    const omitted = Array.isArray(json.omittedSources) ? json.omittedSources.length : 0;
    return `${command}: ${pages.length} source page(s), ${cut} cut, ${omitted} left out, ${output.text.length.toLocaleString()} characters total`;
  }

  if (Array.isArray(json.opportunities)) {
    return `${command}: ${json.opportunities.length} result(s)${json.nextCursor ? " (more available)" : ""}`;
  }

  return undefined;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      remote: { type: "string" },
      type: { type: "string" },
      limit: { type: "string" },
      location: { type: "string" },
      "remote-only": { type: "boolean" },
      source: { type: "string" },
      out: { type: "string" },
      raw: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  const [command, ...rest] = positionals;

  if (!command || values.help) {
    console.log(USAGE);
    return command ? 0 : 1;
  }

  const connection = await connectRoute(values.remote ?? process.env.MCP_URL);
  console.error(`Testing: ${connection.target}`);

  try {
    if (command === "tools") {
      const { tools } = await connection.client.listTools();
      for (const tool of tools) {
        const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
        const names = Object.keys(schema.properties ?? {});
        const required = new Set(schema.required ?? []);
        console.log(`\n${tool.name}`);
        console.log(`  ${(tool.description ?? "").slice(0, 160)}`);
        console.log(`  arguments: ${names.map((n) => (required.has(n) ? `${n}*` : n)).join(", ") || "(none)"}`);
      }
      console.log("\n* required");
      return 0;
    }

    let toolName: string;
    let args: Record<string, unknown> = {};

    switch (command) {
      case "health":
        toolName = "health_check";
        break;
      case "search":
        toolName = "search_opportunities";
        if (rest.length) args.keyword = rest.join(" ");
        if (values.type) args.type = values.type;
        if (values.limit) args.limit = Number(values.limit);
        if (values.location) args.location = values.location;
        if (values["remote-only"]) args.remote = true;
        break;
      case "get":
      case "prepare":
        if (!rest[0]) {
          console.error(`The ${command} command needs a URL.\n`);
          console.error(USAGE);
          return 1;
        }
        toolName = command === "get" ? "get_opportunity" : "prepare_opportunity";
        args.url = rest[0];
        if (command === "prepare" && values.source) args.sourceContent = values.source;
        break;
      case "call":
        if (!rest[0]) {
          console.error("The call command needs a tool name.\n");
          console.error(USAGE);
          return 1;
        }
        toolName = rest[0];
        args = rest[1] ? JSON.parse(rest[1]) : {};
        break;
      default:
        console.error(`Unknown command: ${command}\n`);
        console.error(USAGE);
        return 1;
    }

    const started = Date.now();
    const output = await callTool(connection.client, toolName, args);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);

    const printable =
      values.raw || output.json === undefined ? output.text : JSON.stringify(output.json, null, 2);

    console.log(printable);

    if (values.out) {
      writeFileSync(values.out, printable, "utf8");
      console.error(`Wrote ${printable.length.toLocaleString()} characters to ${values.out}`);
    }

    const summary = summarize(toolName, output);
    if (summary) console.error(summary);
    console.error(`${output.isError ? "ERROR" : "OK"} in ${seconds}s`);

    return output.isError ? 1 : 0;
  } finally {
    await connection.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
