import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { OPPORTUNITY_SEARCH_TYPES } from "../../opportunities/providers/types.js";

import { OpportunitySearchService } from "../../opportunities/services/searchService.js";

import { summarizeForSearch } from "../../opportunities/summary.js";

import { withUntrustedNotice } from "./untrustedNotice.js";

import { runTool } from "./toolErrors.js";

/**
 * Single shared search service instance.
 *
 * Later we may inject this through a proper
 * dependency container.
 */
const searchService = new OpportunitySearchService();

/**
 * Registers the search_opportunities tool.
 */
export function registerSearchOpportunitiesTool(server: McpServer): void {
  server.registerTool(
    "search_opportunities",

    {
      title: "Search Opportunities",

      description:
        "Searches Route's supported opportunity sources for jobs, hackathons and grants. Use keyword, type, remote, location, limit, and cursor to control the search. limit is the number of results per source and defaults to 10. Set location to the country or region the candidate can work from (for example \"Nigeria\") to hide jobs restricted to other places; jobs open worldwide or with no stated location are kept. The keyword matches job titles, companies and tags by default; set searchDescription to true to also search the full description text. The response includes a freshness list that says how old each source's data is (some sources are kept for a few minutes). If a source fails, the response includes a warnings list and still returns results from the other sources. Descriptions in search results are short plain-text previews; call get_opportunity or prepare_opportunity with an opportunity's url for the full text.",

      inputSchema: {
        keyword: z.string().nullish(),

        type: z.enum(OPPORTUNITY_SEARCH_TYPES).nullish(),

        remote: z.boolean().nullish(),

        location: z.string().nullish(),

        searchDescription: z.boolean().nullish(),

        limit: z.number().int().positive().nullish(),

        cursor: z.string().nullish(),
      },
    },

    async (input) =>
      runTool("search_opportunities", async () => {
        const result = await searchService.search({
          keyword: input.keyword ?? undefined,
          type: input.type ?? undefined,
          remote: input.remote ?? undefined,
          location: input.location ?? undefined,
          searchDescription: input.searchDescription ?? undefined,
          limit: input.limit ?? undefined,
          cursor: input.cursor ?? undefined,
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                withUntrustedNotice({
                  ...result,
                  opportunities: result.opportunities.map(summarizeForSearch),
                }),
              ),
            },
          ],
        };
      }),
  );
}
