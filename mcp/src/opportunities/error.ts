/**
 * An error whose message is safe to show to the person using Route.
 *
 * Route throws this when an outside source fails in a way the user
 * can understand, for example "Grants.gov request failed with status
 * 503." or a timeout.
 *
 * Every other error is treated as unexpected. Its details are written
 * to the server log, and callers only see a generic message, so
 * internal details (database names, stack traces, file paths) are
 * never sent to the AI client.
 */
export class UpstreamError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);

    this.name = "UpstreamError";
  }
}

/**
 * An error caused by what the caller asked for, such as a missing
 * required field. Its message tells the caller how to fix the request,
 * so it is always safe and useful to show.
 */
export class InvalidRequestError extends Error {
  constructor(message: string) {
    super(message);

    this.name = "InvalidRequestError";
  }
}

/**
 * Longest error message passed on to callers.
 */
export const MAX_ERROR_MESSAGE_LENGTH = 200;

/**
 * Return the message of an UpstreamError or InvalidRequestError,
 * shortened if needed, or undefined for any other kind of error.
 */
export function safeErrorMessage(error: unknown): string | undefined {
  if (
    !(error instanceof UpstreamError) &&
    !(error instanceof InvalidRequestError)
  ) {
    return undefined;
  }

  return error.message.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${error.message.slice(0, MAX_ERROR_MESSAGE_LENGTH)}...`
    : error.message;
}
