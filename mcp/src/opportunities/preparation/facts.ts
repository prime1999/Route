/**
 * The trust model for prepared opportunity facts.
 *
 * An agent that acts on a fact needs to know where it came from, how sure
 * Route is, and when it was read. Every fact therefore carries:
 *
 * - evidence:   the source page and a verbatim excerpt that supports it
 * - confidence: how clearly the source stated it
 * - status:     extracted, conflicting (sources disagree) or unknown
 * - checkedAt:  when the source was read
 *
 * "Unknown" is a first-class answer. A missing fact is never rounded up to
 * an approval. The status "verified" is reserved for a later verify-now
 * check that re-reads the source and confirms the evidence still holds.
 */

export type SourcePageKind =
  | "overview"
  | "rules"
  | "resources"
  | "updates"
  | "update"
  | "dates"
  /** A single listing page (for example a job posting). */
  | "listing"
  /** Structured data from an API or an embedded JSON record. */
  | "api"
  | "other";

export type Confidence = "high" | "medium" | "low";

export interface FactEvidence {
  /** The page the evidence was read from. */
  url: string;
  page: SourcePageKind;
  /** Verbatim text from that page. */
  excerpt: string;
  /**
   * Where on the page it was read, when that part is not included in the
   * page text Route returns (for example a header panel).
   */
  location?: string;
  /**
   * For evidence read from a structured record: the field it came from,
   * as a dotted path such as "synopsis.awardCeiling".
   */
  field?: string;
}

export interface Fact<T> {
  status: "extracted" | "conflicting";
  value: T;
  confidence: Confidence;
  evidence: FactEvidence[];
  /** ISO time the source pages were read. */
  checkedAt: string;
  /** Anything a reader should know about how far to trust this value. */
  note?: string;
}

export interface UnknownFact {
  status: "unknown";
  value: null;
  /** Why Route could not establish this fact. */
  reason: string;
  checkedAt: string;
}

export type MaybeFact<T> = Fact<T> | UnknownFact;

export function unknownFact(reason: string, checkedAt: string): UnknownFact {
  return { status: "unknown", value: null, reason, checkedAt };
}

const MAX_EXCERPT_CHARS = 400;

/** Build a verbatim excerpt, capped so evidence stays small. */
export function excerptOf(text: string | string[]): string {
  const joined = (Array.isArray(text) ? text.join("\n") : text).trim();
  return joined.length > MAX_EXCERPT_CHARS
    ? joined.slice(0, MAX_EXCERPT_CHARS) + "…"
    : joined;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

/** Label a retrieved page by its role, from its URL. */
export function classifyPage(url: string, overviewUrl: string): SourcePageKind {
  const path = pathOf(url);

  if (url.replace(/\/+$/, "") === overviewUrl.replace(/\/+$/, "")) return "overview";
  if (path === "/rules") return "rules";
  if (path === "/resources") return "resources";
  if (path === "/updates") return "updates";
  if (/^\/updates\/\d+/.test(path)) return "update";
  if (path === "/details/dates") return "dates";

  return "other";
}
