import { OPPORTUNITY_TYPES } from "../types.js";

import type { Freshness } from "../freshness.js";

import type { Opportunity, OpportunityType } from "../types.js";

import type { OpportunityPreparationContext } from "../preparation/types.js";

/**
 * Represents the opportunity types that a provider search can target.
 *
 * "all" is a Route-level search concept. Individual providers still
 * declare the specific opportunity types they support through
 * `supportedTypes`.
 */
export const OPPORTUNITY_SEARCH_TYPES = [...OPPORTUNITY_TYPES, "all"] as const;

export type OpportunitySearchType = (typeof OPPORTUNITY_SEARCH_TYPES)[number];

/**
 * How many opportunities each source returns when the caller does not
 * ask for a specific number.
 *
 * The Search Service and every provider read this one value, so the
 * default cannot drift between them.
 */
export const DEFAULT_PROVIDER_LIMIT = 10;

/**
 * Parameters accepted by an opportunity provider during a search.
 *
 * Providers receive these parameters from the Provider Manager, but
 * each provider is responsible for interpreting them according to
 * the semantics of its own data source.
 */
export interface OpportunitySearchParams {
  /**
   * Optional keyword used to filter opportunities.
   *
   * The keyword is intentionally free-form. Route does not restrict
   * users to a predefined list of skills or interests.
   */
  keyword?: string;

  /**
   * Optional opportunity type to search for.
   *
   * "all" is handled by Route's provider/search infrastructure rather
   * than representing a native provider type.
   */
  type?: OpportunitySearchType;

  /**
   * Optional remote-work/location filter.
   *
   * The provider decides how this maps to its source's own data model.
   */
  remote?: boolean;

  /**
   * Optional location the caller can work from, such as a country
   * or region ("Nigeria", "Africa", "Canada").
   *
   * Providers use it to leave out opportunities that are clearly
   * restricted to somewhere else. Opportunities with no stated
   * location, or that are open worldwide, are always kept so that
   * missing data never hides a possible match.
   *
   * Providers whose source has no location restriction (for example
   * online hackathons) simply ignore it.
   */
  location?: string;

  /**
   * When true, the keyword is also matched against the full
   * description text, not just the title, company and tags.
   *
   * Defaults to false. Descriptions are long and often mention
   * unrelated technologies, so matching on them returns many jobs
   * that merely mention the keyword in passing.
   *
   * Providers that only match on their own short fields may ignore it.
   */
  searchDescription?: boolean;

  /**
   * Maximum number of opportunities the provider should return
   * for this search request.
   */
  limit?: number;

  /**
   * Opaque provider-specific continuation cursor.
   *
   * Route passes this back to the same provider on subsequent pages.
   * The provider owns the meaning and format of this cursor.
   */
  cursor?: string;
}

/**
 * The result returned by an individual opportunity provider.
 */
export interface OpportunityProviderResult {
  /**
   * Normalized opportunities returned by the provider.
   */
  opportunities: Opportunity[];

  /**
   * Provider-specific cursor for continuing the search.
   *
   * When omitted, the provider has no more results to return.
   */
  nextCursor?: string;

  /**
   * How fresh this provider's data is.
   *
   * Providers that keep data for a while (Remote OK's feed) set this.
   * When it is omitted, the data was fetched live for this request and
   * the Provider Manager reports it as just refreshed.
   */
  freshness?: Freshness;
}

/**
 * Contract every Route opportunity provider must implement.
 *
 * Providers are responsible for translating their external source
 * into Route's normalized Opportunity model and for handling
 * source-specific retrieval/enrichment behavior.
 */
export interface OpportunityProvider {
  /**
   * Unique provider name used internally by Route.
   *
   * This name is also used when storing provider-specific pagination
   * state inside Route's opaque search cursor.
   */
  readonly name: string;

  /**
   * Opportunity types supported by this provider.
   */
  readonly supportedTypes: readonly OpportunityType[];

  /**
   * Determines whether this provider owns the supplied URL.
   *
   * This method should only answer the ownership question.
   * It should NOT perform network requests or retrieve the resource.
   *
   * Keeping URL ownership separate from retrieval allows the
   * Provider Manager to resolve the correct provider before calling
   * getByUrl().
   */
  canHandleUrl(url: string): boolean;

  /**
   * Searches the provider's external source and normalizes the
   * returned results into Route opportunities.
   */
  search(params: OpportunitySearchParams): Promise<OpportunityProviderResult>;

  /**
   * Retrieves a single opportunity directly from its source URL.
   *
   * The provider is responsible for validating the URL according
   * to its own source rules, retrieving the resource, and
   * normalizing it into Route's Opportunity model.
   *
   * Returning null means the provider could not resolve the
   * requested opportunity.
   */
  getByUrl(url: string): Promise<Opportunity | null>;

  /**
   * Retrieves additional source information needed to prepare
   * for an opportunity.
   *
   * The Opportunity is passed in because the provider has already
   * resolved the opportunity through getByUrl(). This method is
   * responsible for enriching that opportunity with preparation-
   * relevant information from the provider's source.
   *
   * When the source provides full descriptive or instructional
   * content, the provider should preserve that content in the
   * returned preparation context rather than replacing it with
   * an LLM-generated summary.
   *
   * Route is responsible for retrieving and organizing source-backed
   * information. A connected AI agent is responsible for reasoning,
   * personalization, and generating preparation advice.
   */
  getPreparationContext(
    opportunity: Opportunity,
  ): Promise<OpportunityPreparationContext>;
}
