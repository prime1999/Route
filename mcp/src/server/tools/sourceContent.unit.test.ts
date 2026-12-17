import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applySourceMode,
  capSourceContent,
  capSources,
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

describe("capSources", () => {
  it("marks truncated pages and reports the original length", () => {
    const { pages } = capSources([page(0, 5000), page(1, 100)], budget);

    assert.equal(pages[0].truncated, true);
    assert.equal(pages[0].originalLength, 5000);
    assert.equal(pages[1].truncated, false);
    assert.equal(pages[1].originalLength, 100);
  });

  it("lists pages dropped for budget instead of silently losing them", () => {
    const input = Array.from({ length: 5 }, (_, i) => page(i, 1200));
    const { pages, omitted } = capSources(input, budget);

    assert.equal(pages.length, 4);
    assert.deepEqual(omitted, [
      { title: undefined, url: "https://example.com/4", originalLength: 1200 },
    ]);
  });
});

describe("applySourceMode", () => {
  const prep = {
    opportunity: { id: "x" },
    sourceContent: [page(0, 30_000), page(1, 20_000)],
    source: { provider: "devpost" },
  };

  it("none drops source text entirely", () => {
    const out = applySourceMode(prep, "none", {});
    assert.equal("sourceContent" in out, false);
    assert.deepEqual(out.opportunity, { id: "x" });
  });

  it("excerpt returns short, marked excerpts", () => {
    const out = applySourceMode(prep, "excerpt", {}) as any;
    assert.equal(out.sourceContent[0].truncated, true);
    assert.ok(out.sourceContent[0].content.length < 1300);
  });

  it("full returns complete page text when it fits the ceiling", () => {
    const out = applySourceMode(prep, "full", {}) as any;
    assert.equal(out.sourceContent[0].content.length, 30_000);
    assert.equal(out.sourceContent[1].content.length, 20_000);
    assert.equal(out.sourceContent[0].truncated, false);
    assert.equal("omittedSources" in out, false);
  });

  it("full still enforces its ceiling and says what was left out", () => {
    const out = applySourceMode(prep, "full", { ROUTE_PREPARE_FULL_SOURCE_CHARS: "35000" }) as any;
    assert.equal(out.sourceContent[1].truncated, true);
    assert.equal(out.sourceContent[1].originalLength, 20_000);
  });

  it("passes through a payload that has no source content", () => {
    const bare = { opportunity: { id: "y" }, sourceContent: undefined };
    const out = applySourceMode(bare, "full", {});
    assert.equal("sourceContent" in out, false);
    assert.deepEqual(out.opportunity, { id: "y" });
  });
});
