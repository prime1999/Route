/**
 * Caps the raw `sourceContent` pages returned by prepare_opportunity.
 *
 * The structured `preparation` data is the primary payload; source pages are
 * supporting evidence, so their size is bounded to protect agent context
 * windows and token quotas.
 */

export const DEFAULT_MAX_SOURCE_CHARS_TOTAL = 4000;
export const DEFAULT_MAX_SOURCE_CHARS_PER_PAGE = 1200;

export interface SourceBudget {
  /** Maximum characters of page content across all pages. */
  totalChars: number;
  /** Maximum characters of content taken from any single page. */
  perPageChars: number;
}

function positiveIntOr(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/**
 * Read the budget from the environment. An unset, empty, non-numeric or
 * non-positive value falls back to the default instead of producing NaN.
 */
export function resolveSourceBudget(
  env: Record<string, string | undefined> = process.env,
): SourceBudget {
  return {
    totalChars: positiveIntOr(
      env.ROUTE_PREPARE_MAX_SOURCE_CHARS,
      DEFAULT_MAX_SOURCE_CHARS_TOTAL,
    ),
    perPageChars: DEFAULT_MAX_SOURCE_CHARS_PER_PAGE,
  };
}

/**
 * Trim pages to fit the budget, in order. Only the characters a page actually
 * uses are charged against the total, so short pages do not waste budget.
 * Pages after the budget is exhausted are dropped.
 */
export function capSourceContent<T extends { content: string }>(
  pages: T[],
  budget: SourceBudget = resolveSourceBudget(),
): T[] {
  let remaining = budget.totalChars;
  const capped: T[] = [];

  for (const page of pages) {
    if (remaining <= 0) break;

    const limit = Math.min(budget.perPageChars, remaining);
    const content =
      page.content.length > limit
        ? page.content.slice(0, limit) + "… [truncated]"
        : page.content;

    remaining -= Math.min(page.content.length, limit);
    capped.push({ ...page, content });
  }

  return capped;
}
