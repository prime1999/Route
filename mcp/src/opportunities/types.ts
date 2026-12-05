/**
 * Every kind of item Route can return.
 *
 * This list is the single source of truth. The TypeScript type, the
 * runtime schemas, the search tool's input and the search service all
 * read from it, so adding a new kind of item (for example "package"
 * or "skill") starts with adding one entry here.
 */
export const OPPORTUNITY_TYPES = ["job", "hackathon", "grant"] as const;

export type OpportunityType = (typeof OPPORTUNITY_TYPES)[number];

export interface Opportunity {
  id: string;
  title: string;
  type: OpportunityType;
  organization: string;
  description: string;
  url: string;
  source: string;
  sourceUrl: string;
  location?: string;
  remote?: boolean;
  deadline?: string;
  prize?: string;
  metadata?: Record<string, unknown>;
}
