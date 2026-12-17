/**
 * Country and region names as sources write them, mapped to plain names.
 */

const REGION_ALIASES: Record<string, string> = {
  "iran islamic republic of": "Iran",
  "iran, islamic republic of": "Iran",
  "korea democratic people's republic of": "North Korea",
  "korea, democratic people's republic of": "North Korea",
  "syrian arab republic": "Syria",
  "russian federation": "Russia",
  "viet nam": "Vietnam",
};

export function normalizeRegion(name: string): string {
  const key = name.replace(/[’‘]/g, "'").trim().toLowerCase();
  return REGION_ALIASES[key] ?? name.trim();
}

/** Split "Brazil, Quebec and Russia" into names. */
export function splitRegionList(text: string): string[] {
  return text
    .split(/,\s*|\s+and\s+/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
    .map(normalizeRegion);
}
