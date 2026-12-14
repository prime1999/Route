import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  capSourceContent,
  resolveSourceBudget,
  type SourceBudget,
} from "./sourceContent.js";

const budget: SourceBudget = { totalChars: 4000, perPageChars: 1200 };
const page = (n: number, length: number) => ({
  url: `https://example.com/${n}`,
  content: "x".repeat(length),
});

describe("capSourceContent", () => {
  it("returns an empty list for no pages", () => {
    assert.deepEqual(capSourceContent([], budget), []);
  });

  it("does not charge short pages the full per-page cap", () => {
    // Ten 100-character pages total 1,000 characters, well inside 4,000.
    // The previous implementation charged 1,200 per page and dropped
    // everything after the fourth.
    const pages = Array.from({ length: 10 }, (_, i) => page(i, 100));
    const capped = capSourceContent(pages, budget);

    assert.equal(capped.length, 10);
    assert.ok(capped.every((p) => !p.content.endsWith("[truncated]")));
  });

  it("truncates a page over the per-page cap and marks it", () => {
    const [only] = capSourceContent([page(0, 5000)], budget);

    assert.equal(only.content.length, 1200 + "… [truncated]".length);
    assert.ok(only.content.endsWith("… [truncated]"));
  });

  it("stops when the total budget is used and trims the last page to fit", () => {
    const pages = Array.from({ length: 5 }, (_, i) => page(i, 1200));
    const capped = capSourceContent(pages, budget);

    // 1200 + 1200 + 1200 + 400 = 4000, so the fifth page is dropped.
    assert.equal(capped.length, 4);
    assert.equal(capped[2].content.length, 1200);
    assert.equal(capped[3].content, "x".repeat(400) + "… [truncated]");
  });

  it("never returns more content characters than the total budget", () => {
    const pages = Array.from({ length: 20 }, (_, i) => page(i, 700 + i * 37));
    const capped = capSourceContent(pages, budget);
    const used = capped.reduce(
      (sum, p) => sum + p.content.replace("… [truncated]", "").length,
      0,
    );

    assert.ok(used <= budget.totalChars);
  });

  it("keeps other fields and does not mutate its input", () => {
    const input = [{ url: "https://example.com/a", title: "A", content: "y".repeat(3000) }];
    const snapshot = structuredClone(input);
    const [out] = capSourceContent(input, budget);

    assert.equal(out.url, "https://example.com/a");
    assert.equal(out.title, "A");
    assert.deepEqual(input, snapshot);
  });
});

describe("resolveSourceBudget", () => {
  it("uses defaults when the variable is unset", () => {
    assert.deepEqual(resolveSourceBudget({}), budget);
  });

  it("accepts a positive number", () => {
    assert.equal(resolveSourceBudget({ ROUTE_PREPARE_MAX_SOURCE_CHARS: "9000" }).totalChars, 9000);
  });

  it("falls back to the default for empty, non-numeric, zero or negative values", () => {
    for (const bad of ["", "abc", "0", "-5", "NaN"]) {
      assert.equal(
        resolveSourceBudget({ ROUTE_PREPARE_MAX_SOURCE_CHARS: bad }).totalChars,
        4000,
        `value ${JSON.stringify(bad)}`,
      );
    }
  });
});
