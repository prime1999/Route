/**
 * ROUTE MCP SERVER - APPLICATION ENTRY POINT
 * -------------------------------------------
 *
 * This file is responsible for exposing the Route MCP server over
 * Streamable HTTP.
 *
 * There are two important responsibilities in this file:
 *
 * 1. Receive HTTP requests from MCP clients.
 *
 * 2. Route those requests to the correct MCP server/transport session.
 *
 * The actual MCP capabilities still live in:
 *
 *     src/server/mcpServer.ts
 *
 * Keeping these responsibilities separate means the HTTP layer does
 * not need to know anything about:
 *
 *     - jobs
 *     - hackathons
 *     - Remote OK
 *     - Devpost
 *     - DynamoDB
 *     - Bedrock
 *     - Alexa+
 *
 * Its job is simply to move MCP messages between the client and the
 * Route MCP server.
 */

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { installLifecycle } from "./lifeCycle.js";

import { createMcpServer } from "./server/mcpServer.js";

/**
 * The port used when running Route locally.
 *
 * We allow the environment to override the port because deployment
 * platforms commonly provide their own PORT environment variable.
 *
 * During local development:
 *
 *     http://localhost:3005
 *
 * The MCP endpoint is the root URL. There is no /mcp path.
 */
const PORT = Number(process.env.PORT ?? 3005);

/**
 * Requests currently being handled.
 *
 * Route's MCP transport is stateless: there are no long-lived sessions,
 * only short-lived per-request transports. We still track the ones in
 * flight so a graceful shutdown can close them (see lifeCycle.ts).
 *
 * The key is an internal request ID, not an MCP session ID.
 */
const activeRequests = new Map<string, { transport: StreamableHTTPServerTransport }>();

/**
 * Create the Node.js HTTP server.
 *
 * We intentionally use Node's native HTTP server here.
 *
 * The MCP SDK already gives us the MCP transport implementation, so
 * Express/Fastify/etc. are unnecessary at this stage.
 */
const httpServer = createServer(async (req, res) => {
  /**
   * Convert the incoming request URL into a standard URL object.
   *
   * For example:
   *
   *     /
   *
   * becomes:
   *
   *     http://localhost:3000/
   */
  const url = new URL(
    req.url ?? "/",
    `http://${req.headers.host ?? `localhost:${PORT}`}`,
  );

  /**
   * While shutting down, ask clients to retry instead of starting
   * sessions that are about to be closed.
   */
  if (lifecycle.isShuttingDown()) {
    res.writeHead(503, {
      "Content-Type": "application/json",
      Connection: "close",
    });

    res.end(
      JSON.stringify({
        error: "Service Unavailable",
        message: "Route is shutting down. Please retry shortly.",
      }),
    );

    return;
  }

  /**
   * Route only the MCP endpoint through the MCP transport.
   *
   * Route's MCP endpoint is deliberately kept simple: it is the
   * server's root URL, with no path:
   *
   *     /
   *
   * Later, once deployed, it will be available through HTTPS.
   */
  if (url.pathname !== "/") {
    res.writeHead(404, {
      "Content-Type": "application/json",
    });

    res.end(
      JSON.stringify({
        error: "Not Found",
        message: "Route MCP endpoint is the root URL (no path).",
      }),
    );

    return;
  }

  /**
   * Route runs the MCP transport in stateless mode.
   *
   * Every request is handled by its own short-lived MCP server and
   * transport. No session ID is issued and none is checked, so:
   *
   * - a restart, redeploy or idle spin-down never leaves a client holding
   *   a dead session (clients that do not re-initialize after a 404 would
   *   otherwise lose every tool until they reconnect), and
   * - any instance can answer any request, so Route can run on several
   *   instances without session affinity.
   *
   * Route's tools are independent request/response calls and keep no
   * per-session state. Shared state (provider caches, the database client)
   * lives in module-level singletons, not in the MCP server object.
   *
   * Stateless mode has no server-to-client stream, so GET and DELETE are
   * answered with 405, which the MCP specification allows.
   */
  if (req.method !== "POST") {
    res.writeHead(405, {
      "Content-Type": "application/json",
      Allow: "POST",
    });

    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Method not allowed. Send MCP requests with POST.",
        },
        id: null,
      }),
    );

    return;
  }

  const requestId = randomUUID();
  const mcpServer = createMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableDnsRebindingProtection: false,
  });

  activeRequests.set(requestId, { transport });

  res.on("close", () => {
    activeRequests.delete(requestId);

    for (const closable of [transport, mcpServer]) {
      Promise.resolve()
        .then(() => closable.close())
        .catch(() => undefined);
    }
  });

  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    console.error("Error handling MCP request:", error);

    if (!res.headersSent) {
      res.writeHead(500, {
        "Content-Type": "application/json",
      });

      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        }),
      );
    }
  }
});

/**
 * Process lifecycle: crash handling, clean shutdown and a clear error
 * when the port is already in use. See src/lifecycle.ts.
 *
 * This is created after the server so it can close it, and before
 * listen() so the server-error handler is ready.
 */
const lifecycle = installLifecycle(httpServer, activeRequests);

/**
 * Start the HTTP server.
 *
 * Once this callback executes, Route is listening for MCP connections.
 */
httpServer.listen(PORT, () => {
  console.log(`
========================================
Route MCP Server
========================================

MCP endpoint:
  http://localhost:${PORT}

Transport:
  Streamable HTTP (stateless)

Temporary tool:
  health_check

Status:
  Running
========================================
`);
});
