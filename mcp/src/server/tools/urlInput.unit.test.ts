import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InvalidRequestError } from "../../opportunities/error.js";
import { requireHttpUrl } from "./urlInput.js";

describe("requireHttpUrl", () => {
  it("accepts http and https URLs and returns the original text", () => {
    assert.equal(requireHttpUrl("https://cognizant-agenticweb.devpost.com/"), "https://cognizant-agenticweb.devpost.com/");
    assert.equal(requireHttpUrl("http://example.com/a?b=1"), "http://example.com/a?b=1");
  });

  it("trims surrounding whitespace but does not rewrite the URL", () => {
    assert.equal(requireHttpUrl("  https://example.com  "), "https://example.com");
  });

  it("rejects text that is not a URL, with a message the caller can act on", () => {
    for (const bad of ["", "   ", "not a url", "example.com/listing", "[Devpost](https://x.devpost.com/)"]) {
      assert.throws(() => requireHttpUrl(bad), InvalidRequestError, JSON.stringify(bad));
    }
  });

  it("rejects non-web schemes", () => {
    for (const bad of ["ftp://example.com/file", "javascript:alert(1)", "file:///etc/passwd"]) {
      assert.throws(() => requireHttpUrl(bad), InvalidRequestError, bad);
    }
  });
});
