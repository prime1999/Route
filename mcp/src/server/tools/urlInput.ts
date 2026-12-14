import { z } from "zod";

import { InvalidRequestError } from "../../opportunities/error.js";

/**
 * Input schema for a tool argument that holds an opportunity URL.
 *
 * This is deliberately a plain string. `z.url()` advertises
 * `"format": "uri"` in the tool's JSON Schema, and some MCP clients
 * (Gemini's function declarations accept only a small set of string
 * formats) reject a tool whose schema contains it. The URL is checked
 * in `requireHttpUrl` instead, so invalid input is still rejected with
 * a clear message.
 */
export function urlInput(description: string) {
  return z.string().min(1).describe(description);
}

/**
 * Confirm that a value is an absolute http(s) URL and return it trimmed.
 *
 * The original text is returned, not a re-serialized URL, so downstream
 * code (provider matching, saved-record keys) sees exactly what the
 * caller sent.
 */
export function requireHttpUrl(value: string): string {
  const trimmed = value.trim();

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidRequestError(
      "`url` must be a full web address, for example https://example.com/listing.",
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new InvalidRequestError("`url` must start with http:// or https://.");
  }

  return trimmed;
}
