import { UpstreamError } from "../error.js";

/**
 * How long one outbound request may take, in milliseconds.
 *
 * The timeout covers the whole request, including reading the
 * response body.
 */
export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

/**
 * fetch() with a timeout.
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
  try {
    return await fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    /**
     * Only the host name is included in messages, so query strings
     * are never copied into them.
     */
    let host = "the source";

    try {
      host = new URL(url).hostname;
    } catch {
      // Keep the generic wording for unparseable URLs.
    }

    if (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      throw new UpstreamError(
        `Request to ${host} timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        { cause: error },
      );
    }

    throw new UpstreamError(`Could not reach ${host}.`, { cause: error });
  }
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
