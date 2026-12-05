import { randomUUID } from "node:crypto";

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { safeErrorMessage } from "../../opportunities/error.js";

/**
 * Run a tool's work and turn any failure into a proper MCP error
 * result (`isError: true`).
 *
 * - Failures Route marked as safe (UpstreamError) show their message.
 * - Every other failure is written to the server log, and the caller
 *   only sees a generic message. This keeps internal details such as
 *   database names or stack traces away from the AI client.
 *
 * The caller can tell a failed call from an empty result, and the
 * server keeps running either way.
 */
export async function runTool(
  toolName: string,
  run: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    const safeMessage = safeErrorMessage(error);

    /**
     * A short reference ties the generic message the caller sees to
     * the detailed entry in the server log.
     */
    const reference = randomUUID().slice(0, 8);

    if (safeMessage) {
      console.warn(`[route] tool "${toolName}" failed: ${safeMessage}`);
    } else {
      console.error(
        `[route] tool "${toolName}" failed unexpectedly (reference ${reference}):`,
        error,
      );
    }

    return {
      isError: true,
      content: [
        {
          type: "text",
          text: safeMessage
            ? `Route could not complete ${toolName}: ${safeMessage}`
            : `Route could not complete ${toolName} because of an unexpected error (reference: ${reference}). Please try again later.`,
        },
      ],
    };
  }
}
