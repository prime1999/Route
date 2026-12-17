import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { getPreparationService } from "../sharedServices.js";

import { withUntrustedNotice } from "./untrustedNotice.js";

import { runTool } from "./toolErrors.js";

import { requireHttpUrl, urlInput } from "./urlInput.js";

import { applySourceMode, type SourceMode } from "./sourceContent.js";

/**
 * Register the prepare_opportunity MCP tool.
 *
 * This tool is the MCP-facing entry point for preparing a single
 * opportunity for downstream AI-agent reasoning.
 *
 * The architecture intentionally keeps this layer thin:
 *
 *      AI Agent
 *          │
 *          │ MCP
 *          ▼
 *   prepare_opportunity
 *          │
 *          ▼
 *   PreparationService
 *          │
 *          ▼
 *   ProviderManager
 *          │
 *          ▼
 *      Provider
 *
 * The tool does NOT contain provider-specific logic.
 *
 * It does not know:
 *
 * - how Remote OK retrieves preparation information
 * - how Devpost retrieves preparation information
 * - how providers parse their source pages
 * - how preparation data is structured internally
 * - how external source content is fetched
 *
 * Those responsibilities belong to the preparation service
 * and provider infrastructure.
 *
 * The purpose of this MCP layer is only to:
 *
 * 1. Define the tool exposed to an MCP client.
 * 2. Validate the incoming URL.
 * 3. Call the application service.
 * 4. Convert the result into an MCP-compatible response.
 */
export function registerPrepareOpportunityTool(server: McpServer): void {
  /**
   * Create the application service used by this tool.
   *
   * PreparationService owns the application-level preparation
   * operation, while this file remains responsible only for
   * exposing that operation through MCP.
   */
  const preparationService = getPreparationService();

  /**
   * Register the MCP tool.
   *
   * The tool accepts a single URL because Route prepares an
   * opportunity identified by its source URL.
   */
  server.registerTool(
    "prepare_opportunity",
    {
      title: "Prepare Opportunity",

      description:
        "Retrieves and organizes the available source information, requirements, eligibility, dates, and submission context for a supported opportunity using its URL. The preparation.facts object holds evidence-backed facts (for example name, opening and closing dates with time zones, status, application link, compensation, eligibility, requirements and, for hackathons, prizes and judging criteria), each with its source excerpt, a confidence level, a status of extracted, conflicting or unknown, and when it was read. Treat unknown as unknown, never as permission. Raw page text is excerpted by default; pages that were cut report truncated and originalLength, and pages left out are listed in omittedSources. Set sourceContent to full to return complete page text.",

      inputSchema: z.object({
        /**
         * The canonical URL of the opportunity.
         *
         * We validate that the value is a valid URL at the MCP
         * boundary so invalid input is rejected before it reaches
         * the application service.
         */
        url: urlInput("The URL of the opportunity to prepare."),
        sourceContent: z
          .enum(["none", "excerpt", "full"])
          .optional()
          .describe(
            "How much raw page text to return beside the structured data. " +
              "'excerpt' (default) returns a short excerpt of each page and " +
              "marks any page that was cut. 'full' returns each page's full " +
              "text and can be long. 'none' returns structured data only.",
          ),
      }),
    },

    /**
     * Tool handler.
     *
     * The MCP SDK has already validated the input against the
     * Zod schema before this handler runs.
     */
    async ({ url: rawUrl, sourceContent: sourceMode }) =>
      runTool("prepare_opportunity", async () => {
        const url = requireHttpUrl(rawUrl);

        /**
         * Ask the application service to prepare the opportunity.
         *
         * PreparationService handles:
         *
         * - retrieving the normalized opportunity
         * - resolving the correct provider
         * - retrieving additional source content
         * - organizing preparation-specific context
         * - preserving source/provenance information
         */
        const preparation = await preparationService.prepareOpportunity(url);

        /**
         * If no registered provider recognizes the URL, or the
         * provider cannot retrieve the opportunity, return a clear
         * human-readable MCP response.
         *
         * We intentionally return a normal tool response rather than
         * introducing a custom error envelope at this stage.
         *
         * The MCP response contract can be refined later after testing
         * this tool through a real MCP client.
         */
        if (preparation === null) {
          return {
            content: [
              {
                type: "text",
                text: `Route could not prepare an opportunity from this URL: ${url}`,
              },
            ],
          };
        }

        /**
         * Return the complete preparation context as JSON.
         *
         * JSON preserves the structured Route contract so an AI agent
         * can reason over:
         *
         * - the normalized opportunity
         * - important dates
         * - requirements
         * - eligibility
         * - constraints
         * - categories
         * - submission information
         * - source content
         * - source/provenance information
         *
         * Route does not summarize or generate advice here.
         *
         * The connected AI agent is responsible for reasoning over this
         * context and turning it into user-specific guidance.
         */
        const mode: SourceMode = sourceMode ?? "excerpt";
        const output = applySourceMode(preparation, mode);

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(withUntrustedNotice(output)),
            },
          ],
        };
      }),
  );
}
