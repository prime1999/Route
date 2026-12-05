export interface TtlCacheOptions {
  /**
   * Used in log messages.
   */
  name: string;

  /**
   * How long a stored value counts as fresh, in milliseconds.
   */
  ttlMs: number;

  /**
   * How much longer than ttlMs a stored value may still be used when
   * refreshing it fails. 0 means never serve an expired value.
   */
  staleOnErrorMs?: number;

  /**
   * Most values kept at once. The least recently used one is dropped
   * first.
   */
  maxEntries?: number;

  /**
   * Replaces Date.now. Used by tests.
   */
  now?: () => number;
}

export interface TtlCacheGetOptions<T> {
  /**
   * Decide whether a loaded value is worth keeping. A value that fails
   * this check is still returned, just not stored. Default: keep all.
   */
  cacheIf?: (value: T) => boolean;
}

interface Entry<T> {
  value: T;
  storedAt: number;
}

const DEFAULT_MAX_ENTRIES = 100;

/**
 * A small in-memory cache with an expiry time.
 *
 * It is used for data that is slow or expensive to fetch and does not
 * change from minute to minute: Remote OK's feed, and the full details
 * of a grant.
 *
 * Behavior:
 *
 * - A fresh value is returned without calling the loader.
 * - Callers that ask for the same key at the same time share one
 *   load instead of each making their own request.
 * - Failed loads are never stored.
 * - When a refresh fails and an older value is still within the
 *   stale-on-error window, that value is returned and a warning is
 *   logged, so a brief outage at the source does not empty the
 *   results.
 *
 * The cache lives in this process only. It is cleared when the server
 * restarts and is not shared between server instances.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  private readonly inFlight = new Map<string, Promise<T>>();

  private readonly now: () => number;

  constructor(private readonly options: TtlCacheOptions) {
    this.now = options.now ?? Date.now;
  }

  async get(
    key: string,
    load: () => Promise<T>,
    getOptions: TtlCacheGetOptions<T> = {},
  ): Promise<T> {
    const entry = this.entries.get(key);

    if (entry && this.now() - entry.storedAt < this.options.ttlMs) {
      /**
       * Move it to the end so the least recently used value is the
       * one dropped when the cache is full.
       */
      this.entries.delete(key);

      this.entries.set(key, entry);

      return entry.value;
    }

    const pending = this.inFlight.get(key);

    if (pending) {
      return pending;
    }

    const promise = this.refresh(key, load, getOptions, entry).finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, promise);

    return promise;
  }

  /**
   * Remove everything. Used by tests.
   */
  clear(): void {
    this.entries.clear();

    this.inFlight.clear();
  }

  private async refresh(
    key: string,
    load: () => Promise<T>,
    getOptions: TtlCacheGetOptions<T>,
    expired: Entry<T> | undefined,
  ): Promise<T> {
    try {
      const value = await load();

      if (!getOptions.cacheIf || getOptions.cacheIf(value)) {
        this.store(key, value);
      }

      return value;
    } catch (error) {
      const staleLimit =
        this.options.ttlMs + (this.options.staleOnErrorMs ?? 0);

      if (expired && this.now() - expired.storedAt < staleLimit) {
        console.warn(
          `[route] ${this.options.name}: refresh failed, using an older cached copy.`,
        );

        return expired.value;
      }

      throw error;
    }
  }

  private store(key: string, value: T): void {
    this.entries.delete(key);

    this.entries.set(key, { value, storedAt: this.now() });

    const maxEntries = this.options.maxEntries ?? DEFAULT_MAX_ENTRIES;

    while (this.entries.size > maxEntries) {
      const oldestKey = this.entries.keys().next().value;

      if (oldestKey === undefined) {
        break;
      }

      this.entries.delete(oldestKey);
    }
  }
}
