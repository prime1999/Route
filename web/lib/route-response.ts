/**
 * Helpers for reading ROUTE's responses in the web app.
 *
 * ROUTE's search tool returns a `freshness` list (how old each source's
 * data is) and, when a source fails, a `warnings` list. These helpers
 * pull them out of the raw tool results so the demo can show them.
 *
 * Everything here is plain TypeScript with no server-only or browser-only
 * APIs, so both the API routes and the client page can import it.
 */

export type SourceFreshness = {
  /** ROUTE's id for the source, for example "remoteok". */
  source: string;
  /** A name people recognize, for example "Remote OK". */
  label: string;
  refreshedAt: string;
  ageSeconds: number;
  /** The age in plain words, for example "3 minutes". */
  age: string;
  /** True when ROUTE is showing an older copy because a refresh failed. */
  stale: boolean;
};

export type SourceWarning = {
  source: string;
  label: string;
  /** What went wrong, as reported by ROUTE. */
  detail: string;
};

export type FreshnessInfo = Omit<SourceFreshness, "source" | "label">;

const SOURCE_LABELS: Record<string, string> = {
  remoteok: "Remote OK",
  devpost: "Devpost",
  grantsgov: "Grants.gov",
};

/** A name people recognize for one of ROUTE's source ids. */
export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read one freshness entry. Returns null when any field is missing or
 * the wrong type, so a malformed entry is ignored instead of shown.
 */
export function parseFreshness(value: unknown): FreshnessInfo | null {
  if (!isRecord(value)) return null;

  const { refreshedAt, ageSeconds, age, stale } = value;

  if (
    typeof refreshedAt !== "string" ||
    Number.isNaN(Date.parse(refreshedAt)) ||
    typeof ageSeconds !== "number" ||
    !Number.isFinite(ageSeconds) ||
    typeof age !== "string" ||
    age === "" ||
    typeof stale !== "boolean"
  ) {
    return null;
  }

  return { refreshedAt, ageSeconds, age, stale };
}

/**
 * Walk tool results and visit every object and array, up to a depth
 * limit.
 */
function walk(
  values: unknown[],
  visit: (record: Record<string, unknown>) => void,
  depth = 0,
): void {
  if (depth > 9) return;

  for (const value of values) {
    if (Array.isArray(value)) {
      walk(value, visit, depth + 1);
    } else if (isRecord(value)) {
      visit(value);
      walk(Object.values(value), visit, depth + 1);
    }
  }
}

/**
 * Collect the freshness entries from search results.
 *
 * If the same source appears more than once (the agent searched
 * twice), the most recently refreshed entry is kept.
 */
export function collectFreshness(values: unknown[]): SourceFreshness[] {
  const bySource = new Map<string, SourceFreshness>();

  walk(values, (record) => {
    if (!Array.isArray(record.freshness)) return;

    for (const entry of record.freshness) {
      if (!isRecord(entry) || typeof entry.source !== "string") continue;

      const info = parseFreshness(entry);

      if (!info) continue;

      const existing = bySource.get(entry.source);

      if (
        !existing ||
        Date.parse(info.refreshedAt) > Date.parse(existing.refreshedAt)
      ) {
        bySource.set(entry.source, {
          source: entry.source,
          label: sourceLabel(entry.source),
          ...info,
        });
      }
    }
  });

  return [...bySource.values()];
}

/**
 * Collect the warnings ROUTE reports when a source could not be
 * searched. ROUTE words them as "Could not search <source>: <reason>".
 */
export function collectWarnings(values: unknown[]): SourceWarning[] {
  const found = new Map<string, SourceWarning>();

  walk(values, (record) => {
    if (!Array.isArray(record.warnings)) return;

    for (const entry of record.warnings) {
      if (typeof entry !== "string" || !entry.trim()) continue;

      const match = entry.match(/^Could not search ([\w-]+):\s*(.+)$/);

      const warning: SourceWarning = match
        ? {
            source: match[1],
            label: sourceLabel(match[1]),
            detail: match[2].trim(),
          }
        : { source: "", label: "A source", detail: entry.trim() };

      found.set(`${warning.source}|${warning.detail}`, warning);
    }
  });

  return [...found.values()];
}

/**
 * Show an ISO date (2027-01-11) as "Jan 11, 2027". Anything else, such
 * as the free-text dates Devpost gives, is returned unchanged.
 */
export function formatDeadline(value?: string): string | undefined {
  if (!value) return undefined;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const date = new Date(`${value}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/**
 * Turn a listing's HTML description into plain text.
 *
 * Descriptions come from third-party sites, so the page only ever shows
 * them as text. This removes the markup so the text reads cleanly.
 */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<\/(p|div|li|ul|ol|h[1-6]|tr|table|section)>|<br\s*\/?>/gi,
      "\n",
    )
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      if (entity.startsWith("#")) {
        const isHex = entity[1]?.toLowerCase() === "x";
        const codePoint = Number.parseInt(
          entity.slice(isHex ? 2 : 1),
          isHex ? 16 : 10,
        );

        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }

      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    })
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
}
