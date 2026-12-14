/**
 * Groq API keys for the demo's assistant.
 *
 * One key is enough. Up to two more can be added as fallbacks, and they
 * are only used when the primary key is rate limited or rejected:
 *
 *   GROQ_API_KEY              primary (used first)
 *   GROQ_API_KEY_FALLBACK_1   optional
 *   GROQ_API_KEY_FALLBACK_2   optional
 *
 * Missing or empty variables are ignored, so a setup with only
 * GROQ_API_KEY works exactly as before. These keys must stay on the
 * server: never put them in a NEXT_PUBLIC_ variable, a response or a log.
 */

export const GROQ_KEY_ENV_NAMES = [
  "GROQ_API_KEY",
  "GROQ_API_KEY_FALLBACK_1",
  "GROQ_API_KEY_FALLBACK_2",
] as const;

type Env = Record<string, string | undefined>;

/** The configured keys in order of preference, without blanks or repeats. */
export function readGroqKeys(env: Env = process.env): string[] {
  const keys: string[] = [];

  for (const name of GROQ_KEY_ENV_NAMES) {
    const value = env[name]?.trim();
    if (value && !keys.includes(value)) keys.push(value);
  }

  return keys;
}

export function hasGroqKeys(env: Env = process.env): boolean {
  return readGroqKeys(env).length > 0;
}

/**
 * True when a failure is about the key or its usage allowance, so
 * another key might succeed: rate limits, token or quota limits, and a
 * rejected key. Anything else (a malformed tool call, a network problem
 * reaching ROUTE) would fail the same way with any key.
 */
export function isKeyRelatedFailure(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403 || status === 413 || status === 429) {
    return true;
  }

  const message = error instanceof Error ? error.message : String(error ?? "");

  return /\b(401|403|413|429)\b|rate limit|tokens per (minute|day)|requests per (minute|day)|quota|invalid[ _]api[ _]key|incorrect api key|request too large/i.test(
    message,
  );
}

/** True when the key itself was refused (as opposed to being out of allowance). */
export function isRejectedKey(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403) return true;

  const message = error instanceof Error ? error.message : String(error ?? "");
  return /invalid[ _]api[ _]key|incorrect api key|\b401\b/i.test(message);
}

/**
 * Read a wait time from text such as "try again in 7.5s", "1m30.2s" or
 * "2h5m". Returns milliseconds, or undefined when there is none.
 */
export function parseRetryAfterMs(message: string): number | undefined {
  const match = message.match(
    /try again in\s+((?:\d+(?:\.\d+)?\s*(?:h|ms|m|s)\s*)+)/i,
  );
  if (!match) return undefined;

  let total = 0;
  const unit = /(\d+(?:\.\d+)?)\s*(h|ms|m|s)/gi;
  let part: RegExpExecArray | null;

  while ((part = unit.exec(match[1])) !== null) {
    const amount = Number(part[1]);
    const scale = { h: 3_600_000, m: 60_000, s: 1000, ms: 1 }[
      part[2].toLowerCase() as "h" | "m" | "s" | "ms"
    ];
    total += amount * scale;
  }

  return total > 0 ? Math.round(total) : undefined;
}

/** How long to avoid a key after a limit with no stated wait. */
const DEFAULT_COOLDOWN_MS = 60_000;
/** Longest cooldown after a stated wait, so a daily limit cannot park a key all day. */
const MAX_COOLDOWN_MS = 30 * 60_000;
/** How long to avoid a key that was rejected. */
const REJECTED_COOLDOWN_MS = 60 * 60_000;

/**
 * Remembers which keys are resting, so a request does not start with a
 * key that has just been limited. It lives in the server process only.
 */
export class GroqKeyPool {
  private readonly keys: string[];
  private readonly restingUntil: number[];
  private readonly now: () => number;

  constructor(keys: string[], now: () => number = Date.now) {
    this.keys = keys;
    this.restingUntil = keys.map(() => 0);
    this.now = now;
  }

  get size(): number {
    return this.keys.length;
  }

  keyAt(index: number): string {
    return this.keys[index];
  }

  /**
   * The order to try keys in: those that are not resting first, in their
   * configured order, then resting ones by whichever frees up soonest.
   * Every key is still tried, so a stale cooldown never leaves a request
   * without an answer.
   */
  order(): number[] {
    const now = this.now();
    const indexes = this.keys.map((_, index) => index);
    const ready = indexes.filter((index) => this.restingUntil[index] <= now);
    const resting = indexes
      .filter((index) => this.restingUntil[index] > now)
      .sort((a, b) => this.restingUntil[a] - this.restingUntil[b]);

    return [...ready, ...resting];
  }

  /** Rest a key after a limit or rejection reported by Groq. */
  markFailed(index: number, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error ?? "");

    const wait = isRejectedKey(error)
      ? REJECTED_COOLDOWN_MS
      : Math.min(parseRetryAfterMs(message) ?? DEFAULT_COOLDOWN_MS, MAX_COOLDOWN_MS);

    this.restingUntil[index] = this.now() + wait;
  }
}

let sharedPool: GroqKeyPool | undefined;

/** The pool for this server process, built from the environment on first use. */
export function getGroqKeyPool(): GroqKeyPool {
  sharedPool ??= new GroqKeyPool(readGroqKeys());
  return sharedPool;
}
