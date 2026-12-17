/**
 * Text helpers for reading page text. Pure functions, no network.
 */

export function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Non-empty lines with whitespace collapsed. */
export function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => squash(line))
    .filter((line) => line.length > 0);
}

/** The index of the first line equal to `label` (ignoring case), or -1. */
export function indexOfLine(lines: string[], label: string, from = 0): number {
  const wanted = label.toLowerCase();
  for (let i = from; i < lines.length; i += 1) {
    if (lines[i]!.toLowerCase() === wanted) return i;
  }
  return -1;
}

/**
 * Lines after a heading, up to the next heading in `ends`. An end label
 * ending in "*" matches any line that starts with it.
 */
export function sectionAfter(
  lines: string[],
  start: string,
  ends: string[],
): string[] | undefined {
  const from = indexOfLine(lines, start);
  if (from < 0) return undefined;

  const stops = ends.map((end) => end.toLowerCase());
  const out: string[] = [];

  for (let i = from + 1; i < lines.length; i += 1) {
    const low = lines[i]!.toLowerCase();
    const stop = stops.some((s) =>
      s.endsWith("*") ? low.startsWith(s.slice(0, -1)) : low === s,
    );
    if (stop) break;
    out.push(lines[i]!);
  }

  return out;
}

const BULLET = /^\s*(?:[-•*·–]|\d+[.)])\s+/;

/** Remove a leading bullet or number marker. */
export function stripBullet(line: string): string {
  return line.replace(BULLET, "").trim();
}

/**
 * The items under a heading such as "Requirements": the lines that follow it
 * until a line matching `stop`. Bullet markers are removed from `items`.
 * `raw` keeps the lines as written, for quoting as evidence. Returns
 * undefined when the heading is not found.
 */
export function itemsUnderHeading(
  lines: string[],
  heading: RegExp,
  stop: RegExp,
): { heading: string; items: string[]; raw: string[] } | undefined {
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return undefined;

  const items: string[] = [];
  const raw: string[] = [];

  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (stop.test(line) || heading.test(line)) break;

    const item = stripBullet(line);
    if (item) {
      items.push(item);
      raw.push(line);
    }
  }

  return { heading: lines[start]!, items, raw };
}

/** The first sentence-like line containing a match, for use as evidence. */
export function lineMatching(lines: string[], pattern: RegExp): string | undefined {
  return lines.find((line) => pattern.test(line));
}

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
};

/** Decode common HTML entities once. "&amp;" is decoded last. */
function decodeEntities(text: string): string {
  let out = text;
  for (const [entity, char] of Object.entries(ENTITIES)) {
    out = out.split(entity).join(char);
  }
  return out
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

/**
 * Convert HTML, including HTML that has been entity-escaped inside JSON, to
 * plain text with one block per line. List items become "- " lines.
 */
export function htmlToText(input: string): string {
  let text = input;

  // Entity-escaped markup, e.g. &lt;p&gt;Hello&lt;/p&gt;. Decode that outer
  // layer first, then read the markup it contained.
  if (/&lt;\/?[a-z][^&]*&gt;/i.test(text)) {
    text = decodeEntities(text);
  }

  text = text
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6]|tr|ul|ol|section)\s*>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, "");

  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}
