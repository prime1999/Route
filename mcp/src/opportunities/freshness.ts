/**
 * How fresh the data in a response is.
 *
 * Some sources are fetched on every request, and some are kept for a
 * few minutes or hours (see the cache in providers/cache.ts). This
 * says when Route last got the data from the source, so the agent and
 * the person can judge it.
 */
export interface Freshness {
  /**
   * When Route last received this data from the source (ISO 8601).
   */
  refreshedAt: string;

  /**
   * Seconds between refreshedAt and this response.
   */
  ageSeconds: number;

  /**
   * The age in plain words, for example "3 minutes".
   */
  age: string;

  /**
   * True when Route tried to refresh the data, failed, and is showing
   * an older copy instead.
   */
  stale: boolean;
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/**
 * Describe an age in seconds as short plain words.
 */
export function describeAge(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));

  if (seconds < 10) {
    return "just now";
  }

  if (seconds < 60) {
    return plural(seconds, "second");
  }

  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) {
    return plural(minutes, "minute");
  }

  const hours = Math.floor(minutes / 60);

  if (hours < 24) {
    return plural(hours, "hour");
  }

  return plural(Math.floor(hours / 24), "day");
}

/**
 * Build the freshness of data that Route received at refreshedAtMs.
 */
export function buildFreshness(
  refreshedAtMs: number,
  stale: boolean,
  nowMs: number = Date.now(),
): Freshness {
  const ageSeconds = Math.max(0, Math.round((nowMs - refreshedAtMs) / 1000));

  return {
    refreshedAt: new Date(refreshedAtMs).toISOString(),
    ageSeconds,
    age: describeAge(ageSeconds),
    stale,
  };
}
