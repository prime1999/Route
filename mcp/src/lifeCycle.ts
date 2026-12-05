import type { Server } from "node:http";

/**
 * The only part of an MCP session that shutdown needs.
 */
export interface ClosableSession {
  transport: { close(): Promise<void> };
}

export interface Lifecycle {
  /**
   * True once shutdown has started. New requests should be refused.
   */
  isShuttingDown(): boolean;

  /**
   * Stop accepting connections, close every MCP session, then exit.
   * Calling it again while it is running does nothing.
   */
  shutdown(reason: string, exitCode: number): Promise<void>;
}

export interface LifecycleOptions {
  /**
   * How long to wait for a clean shutdown before forcing the exit.
   */
  timeoutMs?: number;

  /**
   * Replaces process.exit. Used by tests.
   */
  exit?: (code: number) => void;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Process lifecycle handling for the Route server.
 *
 * Without this:
 *
 * - one stray promise rejection could crash the whole server, ending
 *   every open MCP session,
 * - stopping the server (Ctrl+C or a deployment restart) would cut
 *   client connections without telling them,
 * - a port that is already in use would end as an unexplained crash.
 *
 * Policy:
 *
 * - Unhandled promise rejection: log it and keep running. A bug in
 *   one request should not end every other session.
 * - Uncaught exception: log it and shut down with exit code 1. The
 *   process may be in a broken state, so a process manager (or you)
 *   should restart it.
 * - SIGINT and SIGTERM: shut down cleanly with exit code 0.
 * - Server error (for example the port is taken): log a clear
 *   message and exit with code 1.
 */
export function installLifecycle(
  httpServer: Server,
  sessions: ReadonlyMap<string, ClosableSession>,
  options: LifecycleOptions = {},
): Lifecycle {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

  const exit = options.exit ?? ((code: number) => process.exit(code));

  let shuttingDown = false;

  async function shutdown(reason: string, exitCode: number): Promise<void> {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;

    console.log(`[route] Shutting down (${reason}).`);

    /**
     * If anything hangs, force the exit. unref() keeps this timer
     * from holding the process open on its own.
     */
    const forceExit = setTimeout(() => {
      console.error("[route] Shutdown timed out. Forcing exit.");

      exit(exitCode);
    }, timeoutMs);

    forceExit.unref();

    /**
     * Stop accepting new connections and drop idle ones.
     */
    httpServer.close();

    httpServer.closeIdleConnections();

    /**
     * Close every MCP session. One session failing to close must not
     * stop the others, so failures are only logged.
     */
    const results = await Promise.allSettled(
      [...sessions.values()].map((session) => session.transport.close()),
    );

    for (const result of results) {
      if (result.status === "rejected") {
        console.error("[route] Error closing a session:", result.reason);
      }
    }

    /**
     * Anything still connected after the sessions are closed is cut.
     */
    httpServer.closeAllConnections();

    clearTimeout(forceExit);

    exit(exitCode);
  }

  httpServer.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        "[route] The port is already in use. Stop the other Route server, or set PORT to a different number.",
      );
    } else {
      console.error("[route] HTTP server error:", error);
    }

    exit(1);
  });

  process.on("SIGINT", () => {
    void shutdown("SIGINT", 0);
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM", 0);
  });

  process.on("unhandledRejection", (reason) => {
    console.error(
      "[route] Unhandled promise rejection. The server keeps running:",
      reason,
    );
  });

  process.on("uncaughtException", (error) => {
    console.error("[route] Uncaught exception:", error);

    void shutdown("uncaught exception", 1);
  });

  return {
    isShuttingDown: () => shuttingDown,
    shutdown,
  };
}
