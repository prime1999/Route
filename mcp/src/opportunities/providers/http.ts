import { UpstreamError } from "../error.js";

/**
 * How long one outbound request may take, in milliseconds.
 *
 * The timeout covers the whole request, including reading the
 * response body.
 */
export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

/**
 * How many times a request is repeated when the connection itself
 * fails (a reset, a DNS hiccup, a connect problem). Such failures are
 * often one-off on slower or less stable networks, and a second try
 * usually succeeds.
 *
 * Every request Route sends to an outside source only reads data, so
 * repeating one is safe. Timeouts are not repeated, because that would
 * double the wait.
 */
const CONNECTION_RETRIES = 1;

const RETRY_DELAY_MS = 500;

/**
 * fetch() with a timeout and one retry after a connection failure.
 *
 * Without a timeout, a source that accepts the connection but never
 * answers would keep a Route tool call waiting forever. With one, the
 * request fails with a clear message, which the Provider Manager turns
 * into a warning while the other sources still return results.
 *
 * A caller can still pass its own `signal` in `init`, which is then
 * used instead of the default timeout.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new UpstreamError(
          `Request to ${hostOf(url)} timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
          { cause: error },
        );
      }

      if (attempt < CONNECTION_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));

        continue;
      }

      /**
       * The error code (for example ECONNRESET or ENOTFOUND) says what
       * kind of connection failure it was. It is a short fixed code,
       * so it is safe to show.
       */
      const code = connectionErrorCode(error);

      throw new UpstreamError(
        `Could not reach ${hostOf(url)}${code ? ` (${code})` : ""}.`,
        { cause: error },
      );
    }
  }
}

/**
 * Only the host name is used in messages, so query strings are never
 * copied into them.
 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "the source";
  }
}

/**
 * Find the Node error code behind a failed fetch, if there is one.
 * fetch() reports connection problems as a generic TypeError whose
 * `cause` holds the real error.
 */
function connectionErrorCode(error: unknown): string | undefined {
  const cause =
    error instanceof Error ? (error as { cause?: unknown }).cause : undefined;

  /**
   * When a host has several addresses, Node tries each one and reports
   * the failures together in an AggregateError, whose `errors` hold
   * the individual codes.
   */
  const nested =
    typeof cause === "object" &&
    cause !== null &&
    Array.isArray((cause as { errors?: unknown }).errors)
      ? ((cause as { errors: unknown[] }).errors as unknown[])
      : [];

  const candidates: unknown[] = [cause, ...nested, error];

  for (const candidate of candidates) {
    const code =
      typeof candidate === "object" && candidate !== null
        ? (candidate as { code?: unknown }).code
        : undefined;

    if (typeof code === "string" && /^[A-Z0-9_]{3,40}$/.test(code)) {
      return code;
    }
  }

  return undefined;
}

/**
 * Read and parse a JSON response body.
 *
 * The timeout started by fetchWithTimeout also covers reading the
 * body, and a body can also arrive cut off or as something that is
 * not JSON (for example an HTML error page). All of these are problems
 * with the outside source, so they become an UpstreamError with a
 * message that says what happened, instead of an unexplained
 * "unexpected error".
 */
export async function readJsonBody(
  response: Response,
  sourceName: string,
): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw describeBodyFailure(error, sourceName);
  }
}

/**
 * Read a text (for example HTML) response body. See readJsonBody.
 */
export async function readTextBody(
  response: Response,
  sourceName: string,
): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    throw describeBodyFailure(error, sourceName);
  }
}

function describeBodyFailure(
  error: unknown,
  sourceName: string,
): UpstreamError {
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return new UpstreamError(
      `${sourceName} took too long to send its response.`,
      { cause: error },
    );
  }

  if (error instanceof SyntaxError) {
    return new UpstreamError(
      `${sourceName} returned a response Route could not read.`,
      { cause: error },
    );
  }

  return new UpstreamError(`The connection to ${sourceName} was interrupted.`, {
    cause: error,
  });
}
