import type { Opportunity } from "../types.js";

import type { OpportunityPreparationContext } from "../preparation/types.js";

import type {
  OpportunityProvider,
  OpportunityProviderResult,
  OpportunitySearchParams,
} from "./types.js";

import { DEFAULT_PROVIDER_LIMIT } from "./types.js";

import { fetchWithTimeout, readJsonBody } from "./http.js";

import { UpstreamError } from "../error.js";

import { TtlCache, type CacheResult } from "./cache.js";

import { buildFreshness } from "../freshness.js";
import { htmlToText } from "../preparation/extraction/text.js";
import { extractGrantsGovFacts } from "./grantsGovFacts.js";

/**
 * Grants.gov's public REST API.
 *
 * Both endpoints are documented by Grants.gov and need no API key
 * or login:
 *
 * - search2 lists funding opportunities,
 * - fetchOpportunity returns the details of one opportunity.
 */
const SEARCH_API = "https://api.grants.gov/v1/api/search2";

const FETCH_API = "https://api.grants.gov/v1/api/fetchOpportunity";

/**
 * Canonical Grants.gov page for one opportunity. Route uses this as
 * the opportunity's URL, and get_opportunity accepts it back.
 */
const DETAIL_URL_PREFIX = "https://www.grants.gov/search-results-detail/";

const DETAIL_URL_PATTERN =
  /^https:\/\/(?:www\.)?grants\.gov\/search-results-detail\/(\d+)\/?$/;

/**
 * Internal cursor prefix used by the Grants.gov provider.
 *
 * Examples:
 * - grantsgov:0
 * - grantsgov:10
 *
 * Unlike Remote OK, Grants.gov paginates natively, so the number is
 * the `startRecordNum` sent to search2.
 */
const CURSOR_PREFIX = "grantsgov:";

/**
 * Upper bound for one request, so a large limit from a caller cannot
 * turn into one very large API call.
 */
const MAX_LIMIT = 100;

/**
 * Time allowed for fetchOpportunity, in milliseconds.
 *
 * Search responses are small, but a full opportunity record can be
 * large (synopsis text, contact details, attachment lists). On a slower
 * connection to Grants.gov's US servers, reading it can take longer
 * than the 15 second default that suits the other requests.
 */
const DETAIL_REQUEST_TIMEOUT_MS = 45_000;

/**
 * How long a grant's full record is reused before it is fetched again.
 */
const DETAIL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * How much older a record may be when a refresh fails and it is used
 * anyway.
 */
const DETAIL_STALE_ON_ERROR_MS = 24 * 60 * 60 * 1000;

/**
 * How long a grant's close date and status are reused. These can
 * change (a grant closes), so they are kept for minutes, not hours.
 */
const DATES_CACHE_TTL_MS = 15 * 60 * 1000;

const DATES_STALE_ON_ERROR_MS = 24 * 60 * 60 * 1000;

/**
 * Searches only show opportunities that are still useful to apply to:
 * upcoming (forecasted) and open (posted).
 */
const OPEN_STATUSES = "forecasted|posted";

/**
 * Used when looking up one specific opportunity, which may already be
 * closed or archived.
 */
const ALL_STATUSES = "forecasted|posted|closed|archived";

type JsonRecord = Record<string, unknown>;

/**
 * The dates and status Route reads from Grants.gov's search results.
 */
interface GrantDates {
  closeDate?: string;
  openDate?: string;
  status?: string;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Return a trimmed string, or undefined for anything that is not a
 * non-empty string. Numbers are accepted because Grants.gov sends some
 * identifiers as numbers and others as strings.
 */
function asString(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Prefix an amount with a dollar sign unless it already has one, so a
 * formatted value such as "$500,000" does not become "$$500,000".
 */
function withDollar(amount: string): string {
  const trimmed = amount.trim();
  return trimmed.startsWith("$") ? trimmed : `$${trimmed}`;
}

/**
 * Convert Grants.gov's MM/DD/YYYY dates to YYYY-MM-DD.
 *
 * Anything else, including an empty string, becomes undefined rather
 * than a guessed date.
 */
function toIsoDate(value: unknown): string | undefined {
  const text = asString(value);

  const match = text?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);

  return match ? `${match[3]}-${match[1]}-${match[2]}` : undefined;
}

/**
 * Collect the `description` of every object in a list such as
 * applicantTypes, fundingInstruments or fundingActivityCategories.
 */
function listDescriptions(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => (isRecord(item) ? asString(item.description) : undefined))
    .filter((item): item is string => item !== undefined);
}

/**
 * Grants.gov opportunity provider.
 *
 * Responsibilities:
 * - search federal funding opportunities
 * - load the details of one opportunity from its Grants.gov URL
 * - normalize both into Route's common Opportunity model
 *
 * Grants.gov lists United States federal funding, and many of these
 * grants are only open to US applicants. The eligibility information
 * in each opportunity's details is what tells you.
 */
export class GrantsGovProvider implements OpportunityProvider {
  readonly name = "grantsgov";

  readonly supportedTypes = ["grant"] as const;

  /**
   * Full opportunity records, kept for hours. Reading one from
   * Grants.gov can take half a minute on a slow connection, and a
   * grant's record rarely changes, so only the first request for a
   * grant pays that cost.
   */
  private readonly detailCache = new TtlCache<JsonRecord | null>({
    name: "Grants.gov details",
    ttlMs: DETAIL_CACHE_TTL_MS,
    staleOnErrorMs: DETAIL_STALE_ON_ERROR_MS,
    maxEntries: 100,
  });

  /**
   * Close dates and statuses. Looking them up is a second request to
   * Grants.gov, so repeat lookups of the same grant reuse the answer.
   */
  private readonly datesCache = new TtlCache<GrantDates>({
    name: "Grants.gov dates",
    ttlMs: DATES_CACHE_TTL_MS,
    staleOnErrorMs: DATES_STALE_ON_ERROR_MS,
    maxEntries: 200,
  });

  canHandleUrl(url: string): boolean {
    return DETAIL_URL_PATTERN.test(url.trim());
  }

  /**
   * Search Grants.gov.
   *
   * The keyword, limit and cursor are passed straight to Grants.gov,
   * which does the matching and pagination itself. Route's `remote`,
   * `location` and `searchDescription` options do not apply to grants
   * and are ignored.
   */
  async search(
    params: OpportunitySearchParams,
  ): Promise<OpportunityProviderResult> {
    const limit = Math.min(
      Math.max(params.limit ?? DEFAULT_PROVIDER_LIMIT, 1),
      MAX_LIMIT,
    );

    const startPosition = this.decodeCursor(params.cursor);

    const keyword = params.keyword?.trim();

    const data = await this.post(SEARCH_API, {
      rows: limit,
      startRecordNum: startPosition,
      oppStatuses: OPEN_STATUSES,
      ...(keyword ? { keyword } : {}),
    });

    const hits = Array.isArray(data?.oppHits) ? data.oppHits : [];

    const opportunities = hits
      .map((hit) => this.normalizeHit(hit))
      .filter((hit): hit is Opportunity => hit !== null);

    const hitCount = typeof data?.hitCount === "number" ? data.hitCount : 0;

    const nextPosition = startPosition + hits.length;

    const hasMore = hits.length > 0 && nextPosition < hitCount;

    return {
      opportunities,
      nextCursor: hasMore ? `${CURSOR_PREFIX}${nextPosition}` : undefined,
    };
  }

  /**
   * Load one opportunity from its Grants.gov detail URL.
   *
   * This takes two API calls:
   *
   * 1. fetchOpportunity returns the full details (synopsis, award
   *    amounts, eligibility, contact).
   * 2. search2, filtered by the opportunity number, returns the close
   *    date and status. fetchOpportunity does not give those in a
   *    form that is documented as stable.
   *
   * If the second call fails, the opportunity is still returned,
   * just without a deadline.
   */
  async getByUrl(url: string): Promise<Opportunity | null> {
    const match = url.trim().match(DETAIL_URL_PATTERN);

    const opportunityId = match?.[1];

    if (!opportunityId) {
      return null;
    }

    const details = await this.detailCache.getWithInfo(
      opportunityId,
      () =>
        this.post(
          FETCH_API,
          { opportunityId: Number(opportunityId) },
          DETAIL_REQUEST_TIMEOUT_MS,
        ),
      /**
       * A grant that Grants.gov could not provide is not remembered.
       */
      { cacheIf: (value) => value !== null },
    );

    const data = details.value;

    if (!data) {
      return null;
    }

    const title = asString(data.opportunityTitle);

    if (!title) {
      return null;
    }

    const number = asString(data.opportunityNumber);

    const synopsis = isRecord(data.synopsis) ? data.synopsis : {};

    const agencyName =
      asString(synopsis.agencyName) ??
      asString(data.owningAgencyCode) ??
      "Unknown agency";

    /**
     * Close date and status come from search2. If the lookup fails,
     * the details are still returned, just without dates.
     */
    let dates: GrantDates = {};

    let datesInfo: CacheResult<GrantDates> | undefined;

    if (number) {
      try {
        datesInfo = await this.datesCache.getWithInfo(
          opportunityId,
          () => this.fetchDates(opportunityId, number),
          /**
           * An answer with no status means the grant was not found in
           * the results, so it is not remembered.
           */
          { cacheIf: (value) => value.status !== undefined },
        );

        dates = datesInfo.value;
      } catch {
        // Keep the details even when the date lookup fails.
      }
    }

    const { closeDate, openDate, status } = dates;

    /**
     * The record and the dates are fetched separately, so the data is
     * only as fresh as the older of the two.
     */
    const freshness = buildFreshness(
      datesInfo
        ? Math.min(details.storedAt, datesInfo.storedAt)
        : details.storedAt,
      details.stale || (datesInfo?.stale ?? false),
    );

    const alns = Array.isArray(data.alns)
      ? data.alns
          .map((item) =>
            isRecord(item) ? asString(item.alnNumber) : undefined,
          )
          .filter((item): item is string => item !== undefined)
      : [];

    return {
      id: `grantsgov:${opportunityId}`,
      title,
      type: "grant",
      organization: agencyName,
      description:
        asString(synopsis.synopsisDesc) ??
        this.fallbackDescription(number, agencyName),
      url: `${DETAIL_URL_PREFIX}${opportunityId}`,
      source: "grantsgov",
      sourceUrl: FETCH_API,
      deadline: closeDate,
      metadata: {
        freshness,
        opportunityNumber: number,
        agencyCode: asString(synopsis.agencyCode),
        status,
        docType: asString(data.docType),
        openDate,
        postedDate: asString(synopsis.postingDate),
        awardCeiling:
          asString(synopsis.awardCeilingFormatted) ??
          asString(synopsis.awardCeiling),
        awardFloor:
          asString(synopsis.awardFloorFormatted) ??
          asString(synopsis.awardFloor),
        costSharing:
          typeof synopsis.costSharing === "boolean"
            ? synopsis.costSharing
            : undefined,
        applicantTypes: listDescriptions(synopsis.applicantTypes),
        fundingInstruments: listDescriptions(synopsis.fundingInstruments),
        fundingCategories: listDescriptions(synopsis.fundingActivityCategories),
        assistanceListings: alns,
        contactName: asString(synopsis.agencyContactName),
        contactEmail: asString(synopsis.agencyContactEmail),
      },
    };
  }

  /**
   * Look up one grant's close date, open date and status in the
   * Grants.gov search results, using its opportunity number.
   */
  private async fetchDates(
    opportunityId: string,
    number: string,
  ): Promise<GrantDates> {
    const lookup = await this.post(SEARCH_API, {
      rows: 5,
      oppNum: number,
      oppStatuses: ALL_STATUSES,
    });

    const hit = (Array.isArray(lookup?.oppHits) ? lookup.oppHits : []).find(
      (candidate) =>
        isRecord(candidate) && asString(candidate.id) === opportunityId,
    );

    if (!isRecord(hit)) {
      return {};
    }

    return {
      closeDate: toIsoDate(hit.closeDate),
      openDate: toIsoDate(hit.openDate),
      status: asString(hit.oppStatus),
    };
  }

  /**
   * Build preparation context for a grant.
   *
   * Everything here comes from fields Grants.gov provided. Route does
   * not judge eligibility or write application advice; that is left
   * to the connected AI agent.
   */
  async getPreparationContext(
    opportunity: Opportunity,
  ): Promise<OpportunityPreparationContext> {
    const metadata = opportunity.metadata ?? {};

    const text = (key: string): string | undefined => asString(metadata[key]);

    const list = (key: string): string[] => {
      const value = metadata[key];

      return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : [];
    };

    const importantDates: { label: string; value: string }[] = [];

    const openDate = text("openDate");

    if (openDate) {
      importantDates.push({ label: "Opens", value: openDate });
    }

    if (opportunity.deadline) {
      importantDates.push({ label: "Closes", value: opportunity.deadline });
    }

    const constraints: { title: string; description?: string }[] = [];

    const ceiling = text("awardCeiling");

    const floor = text("awardFloor");

    if (ceiling) {
      constraints.push({ title: "Award ceiling", description: withDollar(ceiling) });
    }

    if (floor) {
      constraints.push({ title: "Award floor", description: withDollar(floor) });
    }

    if (typeof metadata.costSharing === "boolean") {
      constraints.push({
        title: "Cost sharing",
        description: metadata.costSharing ? "Required" : "Not required",
      });
    }

    const eligibility = list("applicantTypes").map((title) => ({ title }));

    const categories = list("fundingCategories").map((name) => ({ name }));

    const retrievedAt = new Date().toISOString();
    const description = htmlToText(opportunity.description ?? "");

    return {
      opportunity,
      preparation: {
        importantDates: importantDates.length > 0 ? importantDates : undefined,
        eligibility: eligibility.length > 0 ? eligibility : undefined,
        constraints: constraints.length > 0 ? constraints : undefined,
        categories: categories.length > 0 ? categories : undefined,
        submission: { submissionUrl: opportunity.url },
        facts: extractGrantsGovFacts(opportunity, retrievedAt),
      },
      sourceContent: description
        ? [
            {
              title: opportunity.title,
              content: description,
              url: opportunity.url,
              kind: "api" as const,
            },
          ]
        : undefined,
      source: {
        provider: this.name,
        url: opportunity.url,
        retrievedAt,
      },
    };
  }

  /**
   * Send a JSON POST request to Grants.gov and return its `data`
   * object.
   *
   * Throws when the HTTP request fails or when Grants.gov reports an
   * error. Returns null when the response has no data object.
   */
  private async post(
    url: string,
    body: JsonRecord,
    timeoutMs?: number,
  ): Promise<JsonRecord | null> {
    const response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
      timeoutMs,
    );

    if (!response.ok) {
      throw new UpstreamError(
        `Grants.gov request failed with status ${response.status}.`,
      );
    }

    const json: unknown = await readJsonBody(response, "Grants.gov");

    if (!isRecord(json)) {
      throw new UpstreamError("Grants.gov returned an unexpected response.");
    }

    if (json.errorcode !== 0) {
      throw new UpstreamError(
        `Grants.gov reported an error: ${asString(json.msg) ?? "unknown error"}.`,
      );
    }

    return isRecord(json.data) ? json.data : null;
  }

  /**
   * Convert one search2 hit into a Route Opportunity.
   *
   * Search hits do not include a description, so a short factual
   * line built from the hit's own fields is used instead. The full
   * synopsis is available through get_opportunity.
   */
  private normalizeHit(hit: unknown): Opportunity | null {
    if (!isRecord(hit)) {
      return null;
    }

    const id = asString(hit.id);

    const title = asString(hit.title);

    if (!id || !title) {
      return null;
    }

    const number = asString(hit.number);

    const agencyName =
      asString(hit.agencyName) ?? asString(hit.agencyCode) ?? "Unknown agency";

    return {
      id: `grantsgov:${id}`,
      title,
      type: "grant",
      organization: agencyName,
      description: this.fallbackDescription(number, agencyName),
      url: `${DETAIL_URL_PREFIX}${id}`,
      source: "grantsgov",
      sourceUrl: SEARCH_API,
      deadline: toIsoDate(hit.closeDate),
      metadata: {
        opportunityNumber: number,
        agencyCode: asString(hit.agencyCode),
        status: asString(hit.oppStatus),
        docType: asString(hit.docType),
        openDate: toIsoDate(hit.openDate),
        assistanceListings: Array.isArray(hit.alnist)
          ? hit.alnist.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
      },
    };
  }

  private fallbackDescription(
    number: string | undefined,
    agencyName: string,
  ): string {
    return number
      ? `US federal funding opportunity ${number} from ${agencyName}.`
      : `US federal funding opportunity from ${agencyName}.`;
  }

  /**
   * Decode a Grants.gov provider cursor into a start position.
   *
   * A missing or malformed cursor starts from the beginning.
   */
  private decodeCursor(cursor?: string): number {
    if (!cursor?.startsWith(CURSOR_PREFIX)) {
      return 0;
    }

    const position = Number(cursor.slice(CURSOR_PREFIX.length));

    return Number.isInteger(position) && position >= 0 ? position : 0;
  }
}
