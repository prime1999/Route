/**
 * Controls how much raw source-page text prepare_opportunity returns.
 *
 * The structured `preparation` data is the primary payload. Source pages
 * are supporting evidence, so by default they are excerpted to protect
 * agent context windows and token quotas. Callers that need everything
 * can ask for the full text.
 */

export type SourceMode = "none" | "excerpt" | "full";

export const DEFAULT_MAX_SOURCE_CHARS_TOTAL = 4000;
export const DEFAULT_MAX_SOURCE_CHARS_PER_PAGE = 1200;

export const FULL_MAX_SOURCE_CHARS_TOTAL = 120_000;
export const FULL_MAX_SOURCE_CHARS_PER_PAGE = 50_000;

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
 * Read the budget for a mode from the environment. An unset, empty,
 * non-numeric or non-positive value falls back to the default instead of
 * producing NaN.
 *
 * - excerpt: ROUTE_PREPARE_MAX_SOURCE_CHARS (default 4000 total, 1200 per page)
 * - full:    ROUTE_PREPARE_FULL_SOURCE_CHARS (default 120000 total, 50000 per page)
 */
export function resolveSourceBudget(
  env: Record<string, string | undefined> = process.env,
  mode: "excerpt" | "full" = "excerpt",
): SourceBudget {
  if (mode === "full") {
    return {
      totalChars: positiveIntOr(
        env.ROUTE_PREPARE_FULL_SOURCE_CHARS,
        FULL_MAX_SOURCE_CHARS_TOTAL,
      ),
      perPageChars: FULL_MAX_SOURCE_CHARS_PER_PAGE,
    };
  }

  return {
    totalChars: positiveIntOr(
      env.ROUTE_PREPARE_MAX_SOURCE_CHARS,
      DEFAULT_MAX_SOURCE_CHARS_TOTAL,
    ),
    perPageChars: DEFAULT_MAX_SOURCE_CHARS_PER_PAGE,
  };
}

interface SourcePage {
  title?: string;
  url?: string;
  content: string;
}

export type CappedPage<T> = T & { truncated: boolean; originalLength: number };

export interface OmittedPage {
  title?: string;
  url?: string;
  originalLength: number;
}

export interface CapResult<T> {
  /** Pages that fit, in order, each marked with whether it was cut. */
  pages: CappedPage<T>[];
  /** Pages dropped because the budget ran out. Their text is not included. */
  omitted: OmittedPage[];
}

/**
 * Trim pages to fit the budget, in order. Only the characters a page
 * actually uses are charged against the total, so short pages do not waste
 * budget. Pages after the budget is exhausted are listed as omitted.
 */
export function capSources<T extends SourcePage>(
  pages: T[],
  budget: SourceBudget = resolveSourceBudget(),
): CapResult<T> {
  let remaining = budget.totalChars;
  const kept: CappedPage<T>[] = [];
  const omitted: OmittedPage[] = [];

  for (const page of pages) {
    const originalLength = page.content.length;

    if (remaining <= 0) {
      omitted.push({ title: page.title, url: page.url, originalLength });
      continue;
    }

    const limit = Math.min(budget.perPageChars, remaining);
    const truncated = originalLength > limit;
    const content = truncated
      ? page.content.slice(0, limit) + "… [truncated]"
      : page.content;

    remaining -= Math.min(originalLength, limit);
    kept.push({ ...page, content, truncated, originalLength });
  }

  return { pages: kept, omitted };
}

/** Convenience wrapper that returns only the kept pages. */
export function capSourceContent<T extends SourcePage>(
  pages: T[],
  budget: SourceBudget = resolveSourceBudget(),
): CappedPage<T>[] {
  return capSources(pages, budget).pages;
}

/**
 * Shape the final prepare_opportunity payload for a source mode.
 *
 * - none:    structured data only, no source text.
 * - excerpt: a short excerpt per page within the default budget.
 * - full:    each page's full text, within a much larger ceiling.
 *
 * Pages that were cut or left out are reported (`truncated`,
 * `originalLength`, `omittedSources`) so the caller knows exactly what is
 * missing and can ask for `full`.
 */
export function applySourceMode<
  P extends { sourceContent?: SourcePage[] },
>(
  preparation: P,
  mode: SourceMode,
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> {
  const output: Record<string, unknown> = { ...preparation };

  if (!preparation.sourceContent || mode === "none") {
    delete output.sourceContent;
    return output;
  }

  const { pages, omitted } = capSources(
    preparation.sourceContent,
    resolveSourceBudget(env, mode),
  );

  output.sourceContent = pages;
  if (omitted.length > 0) {
    output.omittedSources = omitted;
  }

  return output;
}
