import type { Opportunity } from "./types.js";

/**
 * Maximum length of the description preview returned by search.
 *
 * Search results are scanned, not studied. The full text is still
 * available through get_opportunity and prepare_opportunity.
 */
export const SEARCH_DESCRIPTION_MAX_LENGTH = 300;

/**
 * The few named HTML entities that appear in provider descriptions.
 */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/**
 * Convert an HTML description into plain text.
 *
 * Steps:
 *
 * 1. drop <script> and <style> blocks completely,
 * 2. turn block-level closing tags and <br> into spaces so words
 *    from neighbouring paragraphs do not run together,
 * 3. remove all remaining tags,
 * 4. decode HTML entities (after tag removal, so an escaped "&lt;b&gt;"
 *    in the text is not mistaken for a real tag),
 * 5. collapse whitespace.
 */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|table|section)>|<br\s*\/?>/gi, " ")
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
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Shorten text to a maximum length without cutting a word in half.
 *
 * Text that already fits is returned unchanged.
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  const cut = text.slice(0, maxLength);

  const lastSpace = cut.lastIndexOf(" ");

  /**
   * Only back up to the last space when that does not throw away
   * most of the preview (for example one very long word).
   */
  const base = lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut;

  return `${base.replace(/[\s,.;:\-]+$/, "")}\u2026`;
}

/**
 * Prepare an opportunity for a search response.
 *
 * Only the description changes: it becomes a short plain-text
 * preview. Every other field is returned as-is.
 */
export function summarizeForSearch(opportunity: Opportunity): Opportunity {
  return {
    ...opportunity,
    description: truncateText(
      htmlToPlainText(opportunity.description),
      SEARCH_DESCRIPTION_MAX_LENGTH,
    ),
  };
}
