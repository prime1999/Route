/**
 * Route MCP smoke test.
 *
 * This checks, end to end and with live data, that the recent search
 * improvements are really running on the server:
 *
 *   1. Remote OK jobs carry a `location`.
 *   2. The `location` filter hides jobs restricted to other places.
 *   3. The keyword matches title / company / tags, not the description.
 *   4. Search results use short plain-text description previews.
 *   5. Responses start with the untrusted-content notice.
 *   6. Grants.gov grants can be searched and opened, and one failing
 *      source does not break a search.
 *
 * Like the other tests in this project, it talks to Route through the
 * MCP protocol, so it exercises the same interface an AI client uses.
 *
 * The server must already be running (and rebuilt with the latest code):
 *
 *     npm run dev
 *
 * Then, in another terminal:
 *
 *     npx tsx src/smoke.test.ts
 *
 * To test a deployed server instead of localhost:
 *
 *     MCP_URL=https://your-server/mcp npx tsx src/smoke.test.ts
 *
 * The script exits with code 1 if any check FAILS. A WARN means the
 * check could not be decided from the live data (for example, no jobs
 * matched) and is not a failure.
 */

import { pathToFileURL } from "node:url";

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

const MCP_URL = process.env.MCP_URL ?? "http://localhost:3005/mcp";

/**
 * What to search for. Change these when the defaults return no jobs:
 *
 *     $env:KEYWORD="react"; $env:LOCATION="Nigeria"; npx tsx src/smoke.test.ts
 *
 * (In macOS/Linux shells: KEYWORD=react LOCATION=Nigeria npx tsx ...)
 */
const KEYWORD = process.env.KEYWORD ?? "typescript";
const LOCATION = process.env.LOCATION ?? "Nigeria";

/**
 * Keyword for the grant checks. Grants.gov has its own keyword search,
 * so a broad word such as "education" or "health" returns results.
 */
const GRANT_KEYWORD = process.env.GRANT_KEYWORD ?? "education";

const GRANT_URL_PATTERN =
  /^https:\/\/(?:www\.)?grants\.gov\/search-results-detail\/\d+\/?$/;

/**
 * Keep these in sync with SEARCH_DESCRIPTION_MAX_LENGTH in
 * src/opportunities/summary.ts and the open-everywhere terms in the
 * Remote OK provider.
 */
const PREVIEW_MAX_LENGTH = 300;
const OPEN_EVERYWHERE_TERMS = [
  "worldwide",
  "anywhere",
  "global",
  "international",
];

/**
 * True when a job's stated location is open to the requested place:
 * it is open worldwide, or it mentions the place.
 */
function isAllowedForLocation(location: string): boolean {
  const text = location.toLowerCase();

  return (
    OPEN_EVERYWHERE_TERMS.some((term) => text.includes(term)) ||
    text.includes(LOCATION.toLowerCase())
  );
}

type Status = "PASS" | "FAIL" | "WARN";

interface CheckResult {
  name: string;
  status: Status;
  detail: string;
}

/**
 * Only the part of the MCP client this test uses. This also lets the
 * checks run against a fake client.
 */
type ToolCaller = Pick<Client, "callTool">;

/**
 * The fields of a returned opportunity that these checks read.
 */
interface ReturnedOpportunity {
  type?: string;
  title?: string;
  organization?: string;
  description?: string;
  url?: string;
  location?: string;
  metadata?: { tags?: unknown; opportunityNumber?: unknown };
}

/**
 * Pull the first text block out of an MCP tool result.
 */
function getText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  if (typeof result !== "object" || result === null || !("content" in result)) {
    throw new Error("MCP tool result does not contain a content field.");
  }

  if (!Array.isArray(result.content)) {
    throw new Error("MCP tool result content is not an array.");
  }

  const block = result.content.find(
    (item: unknown) =>
      typeof item === "object" &&
      item !== null &&
      "type" in item &&
      item.type === "text" &&
      "text" in item &&
      typeof item.text === "string",
  );

  if (!block) {
    throw new Error("MCP tool result has no text block.");
  }

  return (block as { text: string }).text;
}

/**
 * Call a tool and parse its JSON text. Returns undefined, with the raw
 * text, when the tool answered with plain text instead of JSON (for
 * example an error message).
 */
async function callJson(
  client: ToolCaller,
  name: string,
  args: Record<string, unknown>,
): Promise<{ data?: Record<string, unknown>; raw: string; seconds: number }> {
  const startedAt = Date.now();

  const raw = getText(await client.callTool({ name, arguments: args }));

  /**
   * How long the call took. A slow call that eventually succeeds is
   * worth knowing about, and a failed one shows how far it got.
   */
  const seconds = Math.round((Date.now() - startedAt) / 100) / 10;

  try {
    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed === "object" && parsed !== null) {
      return { data: parsed as Record<string, unknown>, raw, seconds };
    }
  } catch {
    // Not JSON. The caller reports the raw text.
  }

  return { raw, seconds };
}

/**
 * Check one freshness entry: when the data was refreshed, its age in
 * numbers and words, and whether it is a stale copy. Returns a
 * description of the problem, or undefined when it is well formed.
 */
function freshnessProblem(entry: unknown): string | undefined {
  if (typeof entry !== "object" || entry === null) {
    return "not an object";
  }

  const fields = entry as Record<string, unknown>;

  if (
    typeof fields.refreshedAt !== "string" ||
    Number.isNaN(Date.parse(fields.refreshedAt))
  ) {
    return "refreshedAt is missing or not a date";
  }

  if (typeof fields.ageSeconds !== "number" || fields.ageSeconds < 0) {
    return "ageSeconds is missing or negative";
  }

  if (typeof fields.age !== "string" || fields.age === "") {
    return "age (plain words) is missing";
  }

  if (typeof fields.stale !== "boolean") {
    return "stale is missing";
  }

  return undefined;
}

function describeFreshness(entry: Record<string, unknown>): string {
  return `${String(entry.age)}${entry.stale === true ? " (stale)" : ""}`;
}

/**
 * Describe a tool answer that was plain text instead of JSON.
 *
 * Route answers with a short generic message, including a reference
 * code, when something unexpected goes wrong. The details are in the
 * server's terminal, so say where to look.
 */
function plainTextDetail(raw: string): string {
  const hint = raw.includes("reference:")
    ? " (the full error is in the server terminal; search it for the reference)"
    : "";

  return `Got plain text instead: ${raw.slice(0, 160)}${hint}`;
}

/**
 * True when the text contains something that looks like an HTML tag.
 */
function hasHtmlTag(text: string): boolean {
  return /<\/?[a-z][^>]*>/i.test(text);
}

/**
 * Checks for the job search improvements (steps 1-5).
 */
async function runJobChecks(client: ToolCaller): Promise<CheckResult[]> {
  const results: CheckResult[] = [];

  const record = (name: string, status: Status, detail: string): void => {
    results.push({ name, status, detail });
  };

  /**
   * 0. Server health.
   */
  const health = await callJson(client, "health_check", {});

  record(
    "server responds",
    health.raw.toLowerCase().includes("running") ? "PASS" : "FAIL",
    health.raw.slice(0, 80),
  );

  /**
   * Search with every new option in use.
   */
  const search = await callJson(client, "search_opportunities", {
    keyword: KEYWORD,
    type: "job",
    location: LOCATION,
    remote: true,
    limit: 5,
  });

  if (!search.data) {
    record("search returns JSON", "FAIL", plainTextDetail(search.raw));

    return results;
  }

  const jobs = Array.isArray(search.data.opportunities)
    ? (search.data.opportunities as ReturnedOpportunity[])
    : [];

  /**
   * Since a failing source no longer breaks a search, the only sign
   * of a problem (a timeout, a rate limit) is the warnings list.
   */
  const mainWarnings = Array.isArray(search.data.warnings)
    ? (search.data.warnings as unknown[]).map(String)
    : [];

  if (mainWarnings.length > 0) {
    record(
      "job sources reported a problem",
      "WARN",
      mainWarnings.join("; ").slice(0, 250),
    );
  }

  /**
   * 5. Untrusted-content notice comes first.
   */
  const firstKey = Object.keys(search.data)[0];

  const noticeText =
    typeof search.data.notice === "string" ? search.data.notice : "";

  record(
    "5. search response starts with the untrusted notice",
    firstKey === "notice" && noticeText.toLowerCase().includes("untrusted")
      ? "PASS"
      : "FAIL",
    firstKey === "notice"
      ? "notice is the first key"
      : `first key is "${firstKey}"`,
  );

  /**
   * 7. The response says how fresh each source's data is.
   */
  const freshnessList = Array.isArray(search.data.freshness)
    ? (search.data.freshness as unknown[])
    : [];

  const freshnessProblems = freshnessList
    .map((entry) => freshnessProblem(entry))
    .filter((problem): problem is string => problem !== undefined);

  record(
    "7. search says how fresh each source's data is",
    freshnessList.length > 0 && freshnessProblems.length === 0
      ? "PASS"
      : "FAIL",
    freshnessList.length === 0
      ? "no freshness list in the response"
      : freshnessProblems.length > 0
        ? freshnessProblems.join("; ")
        : freshnessList
            .map(
              (entry) =>
                `${String((entry as Record<string, unknown>).source)}: ${describeFreshness(entry as Record<string, unknown>)}`,
            )
            .join(", "),
  );

  if (jobs.length === 0) {
    /**
     * Nothing matched. Run three wider searches to find out why, so
     * the result says which filter removed the jobs instead of just
     * "no results".
     */
    const probeWarnings = new Set<string>(mainWarnings);

    const probeJobs = async (
      extra: Record<string, unknown>,
    ): Promise<ReturnedOpportunity[]> => {
      const probe = await callJson(client, "search_opportunities", {
        type: "job",
        limit: 30,
        ...extra,
      });

      for (const warning of Array.isArray(probe.data?.warnings)
        ? (probe.data.warnings as unknown[])
        : []) {
        probeWarnings.add(String(warning));
      }

      return Array.isArray(probe.data?.opportunities)
        ? (probe.data.opportunities as ReturnedOpportunity[])
        : [];
    };

    const anyJobs = await probeJobs({});

    const keywordOnly = await probeJobs({ keyword: KEYWORD });

    const keywordWithDescription = await probeJobs({
      keyword: KEYWORD,
      searchDescription: true,
    });

    let likelyCause: string;

    /**
     * Jobs for this keyword that the location filter really would
     * hide: they state a location that is neither open worldwide nor
     * the requested place. Showing only these keeps the message from
     * blaming the location filter when it is not the cause.
     */
    const reallyHidden = keywordOnly.filter(
      (job) => job.location && !isAllowedForLocation(job.location),
    );

    const hiddenLocations = reallyHidden
      .slice(0, 5)
      .map((job) => `${job.title} [${job.location}]`)
      .join("; ");

    if (mainWarnings.length > 0) {
      likelyCause =
        "The job search itself reported a source problem (see the warning), so jobs may exist but could not be fetched this time. Run the test again.";
    } else if (
      anyJobs.length === 0 &&
      (keywordOnly.length > 0 || keywordWithDescription.length > 0)
    ) {
      likelyCause =
        "The results changed between calls: no jobs without a keyword, but jobs with one. Remote OK is probably failing or rate-limiting some requests, since several searches ran within seconds.";
    } else if (anyJobs.length === 0) {
      likelyCause =
        "Remote OK returned no jobs at all. The feed may be unreachable, blocked or rate-limited from this machine.";
    } else if (keywordOnly.length > 0 && reallyHidden.length > 0) {
      likelyCause = `The location filter removed every match. Jobs with a stated location other than worldwide or ${LOCATION} are hidden. Hidden job(s): ${hiddenLocations}`;
    } else if (keywordOnly.length > 0) {
      likelyCause = `Jobs exist for this keyword and none are restricted away from ${LOCATION}, so the empty result was probably a one-off failure. Run the test again.`;
    } else if (keywordWithDescription.length > 0) {
      likelyCause =
        "No job has the keyword in its title, company or tags; it only appears in descriptions. Try a broader keyword or searchDescription: true.";
    } else {
      likelyCause =
        "No job mentions the keyword anywhere right now. Try a different keyword.";
    }

    const warningText =
      probeWarnings.size > 0
        ? ` Source warnings: ${[...probeWarnings].join("; ").slice(0, 250)}`
        : "";

    record(
      "search found jobs",
      "WARN",
      `No jobs matched, so checks 1-4 could not be decided. Without any filter: ${anyJobs.length} job(s); keyword only: ${keywordOnly.length}; keyword in description too: ${keywordWithDescription.length}. Likely cause: ${likelyCause}${warningText}`,
    );

    return results;
  }

  record("search found jobs", "PASS", `${jobs.length} job(s)`);

  /**
   * 1. Jobs carry a location.
   */
  const withLocation = jobs.filter(
    (job) => typeof job.location === "string" && job.location.trim() !== "",
  );

  record(
    "1. jobs include a location",
    withLocation.length > 0 ? "PASS" : "FAIL",
    withLocation.length > 0
      ? `${withLocation.length} of ${jobs.length} have one (e.g. "${withLocation[0]?.location}")`
      : "None have one. Remote OK may name the field differently; log one raw job.",
  );

  /**
   * 2. Location filter: every job with a location must be open
   * everywhere or mention the requested place.
   */
  const wrongPlace = jobs.filter((job) => {
    if (!job.location) {
      return false;
    }

    return !isAllowedForLocation(job.location);
  });

  record(
    "2. location filter hides other places",
    wrongPlace.length === 0 ? "PASS" : "FAIL",
    wrongPlace.length === 0
      ? "no job is restricted to another place"
      : `restricted job(s) returned: ${wrongPlace.map((job) => `${job.title} [${job.location}]`).join("; ")}`,
  );

  /**
   * 3. Keyword matches title / company / tags.
   */
  const missingKeyword = jobs.filter((job) => {
    const tags = Array.isArray(job.metadata?.tags)
      ? job.metadata.tags.join(" ")
      : "";

    const haystack =
      `${job.title ?? ""} ${job.organization ?? ""} ${tags}`.toLowerCase();

    return !haystack.includes(KEYWORD.toLowerCase());
  });

  record(
    "3. keyword matches title, company or tags",
    missingKeyword.length === 0 ? "PASS" : "FAIL",
    missingKeyword.length === 0
      ? "every job names the keyword outside its description"
      : `no keyword outside description: ${missingKeyword.map((job) => job.title).join("; ")}`,
  );

  /**
   * 4. Search descriptions are short plain-text previews.
   */
  const badPreviews = jobs.filter((job) => {
    const description = job.description ?? "";

    /**
     * One extra character is allowed for the trailing ellipsis.
     */
    return (
      description.length > PREVIEW_MAX_LENGTH + 1 || hasHtmlTag(description)
    );
  });

  const longest = Math.max(
    ...jobs.map((job) => (job.description ?? "").length),
  );

  record(
    "4. descriptions are short plain text",
    badPreviews.length === 0 ? "PASS" : "FAIL",
    badPreviews.length === 0
      ? `longest preview is ${longest} characters, no HTML`
      : `too long or contains HTML: ${badPreviews.map((job) => job.title).join("; ")}`,
  );

  /**
   * 3b. Opting in to description search must not return fewer jobs.
   */
  const narrow = await callJson(client, "search_opportunities", {
    keyword: KEYWORD,
    type: "job",
    limit: 30,
  });

  const wide = await callJson(client, "search_opportunities", {
    keyword: KEYWORD,
    type: "job",
    limit: 30,
    searchDescription: true,
  });

  const narrowCount = Array.isArray(narrow.data?.opportunities)
    ? narrow.data.opportunities.length
    : -1;

  const wideCount = Array.isArray(wide.data?.opportunities)
    ? wide.data.opportunities.length
    : -1;

  record(
    "3b. searchDescription returns at least as many jobs",
    narrowCount >= 0 && wideCount >= narrowCount ? "PASS" : "FAIL",
    `title/company/tags only: ${narrowCount}, with description: ${wideCount}`,
  );

  /**
   * get_opportunity returns the notice and the full description.
   */
  const first = jobs[0];

  if (!first?.url) {
    record("get_opportunity", "WARN", "first search result has no url");

    return results;
  }

  const detail = await callJson(client, "get_opportunity", { url: first.url });

  if (!detail.data) {
    record("get_opportunity returns JSON", "FAIL", plainTextDetail(detail.raw));

    return results;
  }

  const detailFirstKey = Object.keys(detail.data)[0];

  record(
    "5b. get_opportunity starts with the untrusted notice",
    detailFirstKey === "notice" ? "PASS" : "FAIL",
    detailFirstKey === "notice"
      ? "notice is the first key"
      : `first key is "${detailFirstKey}"`,
  );

  const fullLength =
    typeof detail.data.description === "string"
      ? detail.data.description.length
      : 0;

  const previewLength = (first.description ?? "").length;

  if (previewLength > PREVIEW_MAX_LENGTH) {
    record(
      "4b. get_opportunity returns the full description",
      "WARN",
      "preview was not shortened",
    );
  } else if (!(first.description ?? "").endsWith("\u2026")) {
    record(
      "4b. get_opportunity returns the full description",
      "WARN",
      "this job's description is short, so full vs preview cannot be compared",
    );
  } else {
    record(
      "4b. get_opportunity returns the full description",
      fullLength > PREVIEW_MAX_LENGTH ? "PASS" : "FAIL",
      `full text is ${fullLength} characters, search preview was ${previewLength}`,
    );
  }

  return results;
}

/**
 * Checks for the Grants.gov provider.
 *
 * Grants.gov is a separate public API, so these run even when the job
 * checks could not be decided.
 */
async function runGrantChecks(client: ToolCaller): Promise<CheckResult[]> {
  const results: CheckResult[] = [];

  const record = (name: string, status: Status, detail: string): void => {
    results.push({ name, status, detail });
  };

  const search = await callJson(client, "search_opportunities", {
    keyword: GRANT_KEYWORD,
    type: "grant",
    limit: 5,
  });

  if (!search.data) {
    record("6. grant search returns JSON", "FAIL", plainTextDetail(search.raw));

    return results;
  }

  /**
   * A source that failed shows up as a warning. It is a FAIL here
   * because this search only uses that one source.
   */
  const warnings = Array.isArray(search.data.warnings)
    ? (search.data.warnings as unknown[]).map(String)
    : [];

  record(
    "6. Grants.gov could be searched",
    warnings.length === 0 ? "PASS" : "FAIL",
    warnings.length === 0 ? "no warnings" : warnings.join("; ").slice(0, 200),
  );

  /**
   * When the source itself failed, "no results" would be a
   * misleading second message.
   */
  if (warnings.length > 0) {
    return results;
  }

  const grants = Array.isArray(search.data.opportunities)
    ? (search.data.opportunities as ReturnedOpportunity[])
    : [];

  if (grants.length === 0) {
    record(
      "6. grant search found results",
      "WARN",
      `No grants matched "${GRANT_KEYWORD}". Try GRANT_KEYWORD=health.`,
    );

    return results;
  }

  const wrongShape = grants.filter(
    (grant) =>
      grant.type !== "grant" ||
      !GRANT_URL_PATTERN.test(grant.url ?? "") ||
      !grant.organization,
  );

  record(
    "6. grant results have the right shape",
    wrongShape.length === 0 ? "PASS" : "FAIL",
    wrongShape.length === 0
      ? `${grants.length} grant(s), e.g. "${grants[0]?.title}"`
      : `bad type, url or organization: ${wrongShape.map((grant) => grant.title).join("; ")}`,
  );

  const first = grants[0];

  if (!first?.url) {
    return results;
  }

  const detail = await callJson(client, "get_opportunity", { url: first.url });

  if (!detail.data) {
    record(
      "6b. get_opportunity opens a grant",
      "FAIL",
      `${plainTextDetail(detail.raw)} [${detail.seconds}s, ${first.url}]`,
    );

    return results;
  }

  const metadata =
    typeof detail.data.metadata === "object" && detail.data.metadata !== null
      ? (detail.data.metadata as Record<string, unknown>)
      : {};

  const detailOk =
    Object.keys(detail.data)[0] === "notice" &&
    detail.data.type === "grant" &&
    typeof detail.data.title === "string" &&
    detail.data.title.length > 0;

  record(
    "6b. get_opportunity opens a grant",
    detailOk ? "PASS" : "FAIL",
    detailOk
      ? `opportunity number ${String(metadata.opportunityNumber ?? "(missing)")}, took ${detail.seconds}s`
      : "expected the notice first, type grant and a title",
  );

  /**
   * Ask for the same grant again. The server keeps recent grant
   * records, so the repeat should be much faster than the first call.
   */
  const repeat = await callJson(client, "get_opportunity", { url: first.url });

  const repeatIsFast =
    repeat.data !== undefined &&
    (repeat.seconds <= 2 || repeat.seconds <= detail.seconds / 2);

  record(
    "6b2. a repeated get_opportunity is fast (cache)",
    repeat.data === undefined ? "FAIL" : repeatIsFast ? "PASS" : "WARN",
    `first call ${detail.seconds}s, repeat ${repeat.seconds}s${
      repeat.data !== undefined && !repeatIsFast
        ? ". The repeat was not much faster: the server may be running older code, or Grants.gov is slow to answer."
        : ""
    }`,
  );

  /**
   * 7b. A single opportunity says how fresh its data is.
   */
  const grantFreshness = metadata.freshness;

  const grantFreshnessProblem = freshnessProblem(grantFreshness);

  record(
    "7b. get_opportunity says how fresh a grant's data is",
    grantFreshnessProblem === undefined ? "PASS" : "FAIL",
    grantFreshnessProblem === undefined
      ? `first call: ${describeFreshness(grantFreshness as Record<string, unknown>)}`
      : grantFreshnessProblem,
  );

  /**
   * Grants.gov also lists upcoming grants with no close date yet,
   * so a missing deadline is only a warning.
   */
  record(
    "6c. grant details include eligibility or award info",
    Array.isArray(metadata.applicantTypes) ||
      metadata.awardCeiling !== undefined
      ? "PASS"
      : "WARN",
    Array.isArray(metadata.applicantTypes)
      ? `${metadata.applicantTypes.length} applicant type(s), close date: ${String(detail.data.deadline ?? "none")}`
      : "no applicant types or award amounts in the details",
  );

  /**
   * A search across every type must keep working, and must report
   * any failing source instead of failing itself.
   */
  const all = await callJson(client, "search_opportunities", {
    keyword: GRANT_KEYWORD,
    type: "all",
    limit: 3,
  });

  const allWarnings = Array.isArray(all.data?.warnings)
    ? (all.data.warnings as unknown[]).map(String)
    : [];

  record(
    "6d. search across all types works",
    all.data && Array.isArray(all.data.opportunities) ? "PASS" : "FAIL",
    all.data
      ? allWarnings.length === 0
        ? `${(all.data.opportunities as unknown[]).length} result(s), no warnings`
        : `${(all.data.opportunities as unknown[]).length} result(s); a source failed: ${allWarnings.join("; ").slice(0, 150)}`
      : "the all-types search did not return JSON",
  );

  return results;
}

/**
 * Run every check against the given client and return the results.
 */
export async function runSmokeTest(client: ToolCaller): Promise<CheckResult[]> {
  const jobResults = await runJobChecks(client);

  const grantResults = await runGrantChecks(client);

  return [...jobResults, ...grantResults];
}

/**
 * Print the results and return how many checks failed.
 */
function printResults(results: CheckResult[]): number {
  console.log("\n========================================");
  console.log("Route MCP Smoke Test");
  console.log("========================================\n");

  for (const result of results) {
    console.log(`[${result.status}] ${result.name}`);
    console.log(`       ${result.detail}`);
  }

  const failed = results.filter((result) => result.status === "FAIL").length;
  const warned = results.filter((result) => result.status === "WARN").length;

  console.log(
    `\n${results.length - failed - warned} passed, ${failed} failed, ${warned} warning(s).`,
  );

  return failed;
}

async function main(): Promise<void> {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");

  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");

  const client = new Client({ name: "route-smoke-test", version: "1.0.0" });

  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL));

  try {
    console.log(`Connecting to ${MCP_URL} ...`);

    await client.connect(transport);

    const failed = printResults(await runSmokeTest(client));

    process.exitCode = failed > 0 ? 1 : 0;
  } catch (error) {
    console.error("\nSmoke test could not run:", error);

    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

/**
 * Only run when executed directly, not when imported.
 */
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main();
}
