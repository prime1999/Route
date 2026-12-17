import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { unknownFact, type MaybeFact } from "../facts.js";
import { parseDateOnlyText, parseIsoDate, parseLongDateTimes } from "./dates.js";
import { parseMoney } from "./money.js";
import { normalizeRegion, splitRegionList } from "./regions.js";
import {
  evidenceProblems,
  extractorFor,
  runExtractor,
  type SourceDocument,
} from "./runner.js";
import { deriveStatus } from "./status.js";
import { htmlToText, itemsUnderHeading, sectionAfter, stripBullet } from "./text.js";

describe("htmlToText", () => {
  it("turns paragraphs, headings and list items into lines", () => {
    const text = htmlToText("<h3>Requirements</h3><ul><li>Python</li><li>SQL</li></ul><p>Apply now</p>");
    assert.equal(text, "Requirements\n- Python\n- SQL\nApply now");
  });

  it("reads HTML that was entity-escaped inside JSON", () => {
    const text = htmlToText("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;p&gt;Second&lt;/p&gt;");
    assert.equal(text, "Hello & welcome\nSecond");
  });

  it("decodes common entities and collapses spaces", () => {
    assert.equal(htmlToText("Tom&nbsp;&amp;&nbsp;Jerry   say &quot;hi&quot;"), 'Tom & Jerry say "hi"');
  });

  it("leaves plain text alone", () => {
    assert.equal(htmlToText("Line one\nLine two"), "Line one\nLine two");
  });
});

describe("text sections", () => {
  const lines = ["Intro", "Requirements", "- 5 years", "2) SQL", "Benefits", "- Snacks"];

  it("finds the items under a heading and strips bullets", () => {
    const found = itemsUnderHeading(lines, /^requirements$/i, /^benefits$/i);
    assert.deepEqual(found, { heading: "Requirements", items: ["5 years", "SQL"], raw: ["- 5 years", "2) SQL"] });
  });

  it("returns undefined when the heading is missing", () => {
    assert.equal(itemsUnderHeading(["a", "b"], /^requirements$/i, /^x$/), undefined);
  });

  it("reads a section up to a stop label", () => {
    assert.deepEqual(sectionAfter(["A", "x", "y", "B", "z"], "A", ["B"]), ["x", "y"]);
    assert.deepEqual(sectionAfter(["A", "x", "Note: hi", "z"], "A", ["note:*"]), ["x"]);
    assert.equal(sectionAfter(["x"], "A", []), undefined);
  });

  it("strips bullet markers", () => {
    assert.equal(stripBullet("• item"), "item");
    assert.equal(stripBullet("12. item"), "item");
    assert.equal(stripBullet("plain"), "plain");
  });
});

describe("dates", () => {
  it("reads long dates with a named zone and applies the right offset", () => {
    const [a, b] = parseLongDateTimes(
      "Submission Period: Tuesday, October 27, 2026 (9:00 am Pacific Time) – Tuesday, December 22, 2026 (12:00 pm Pacific Time)",
    );
    assert.equal(a!.iso, "2026-10-27T09:00:00-07:00");
    assert.equal(b!.iso, "2026-12-22T12:00:00-08:00");
  });

  it("keeps a time without an instant when the zone is unknown", () => {
    const [d] = parseLongDateTimes("Monday, March 1, 2027 (9:00 am Mars Time)");
    assert.equal(d!.local, "2027-03-01T09:00");
    assert.equal(d!.iso, undefined);
  });

  it("reads a date with no time", () => {
    assert.deepEqual(parseDateOnlyText("Dec 22, 2026"), { local: "2026-12-22", timezone: "unknown" });
    assert.equal(parseDateOnlyText("sometime soon"), undefined);
  });

  it("reads ISO dates, with and without a time or zone", () => {
    assert.deepEqual(parseIsoDate("2027-01-30"), { local: "2027-01-30", timezone: "unknown" });
    assert.deepEqual(parseIsoDate("2027-01-30T10:00:00"), { local: "2027-01-30T10:00", timezone: "unknown" });
    assert.deepEqual(parseIsoDate("2027-01-15T00:00:00Z"), {
      local: "2027-01-15T00:00",
      timezone: "UTC",
      iso: "2027-01-15T00:00:00+00:00",
    });
    assert.equal(parseIsoDate("2027-01-15T10:30:00-0500")!.iso, "2027-01-15T10:30:00-05:00");
    assert.equal(parseIsoDate("next week"), undefined);
  });
});

describe("parseMoney", () => {
  it("reads symbols, codes, suffixes and open-ended amounts", () => {
    assert.deepEqual(parseMoney("$15,000"), { amount: 15000 });
    assert.deepEqual(parseMoney("$1,500 USD"), { amount: 1500, currency: "USD" });
    assert.deepEqual(parseMoney("USD 120000"), { amount: 120000, currency: "USD" });
    assert.deepEqual(parseMoney("€5,000"), { amount: 5000, currency: "EUR" });
    assert.deepEqual(parseMoney("$120K"), { amount: 120000 });
    assert.deepEqual(parseMoney("$120,000+"), { amount: 120000, openEnded: true });
  });

  it("does not read a bare number as money unless allowed", () => {
    assert.equal(parseMoney("6 winners"), undefined);
    assert.deepEqual(parseMoney("500000", { allowBare: true, defaultCurrency: "USD" }), { amount: 500000, currency: "USD" });
  });
});

describe("regions", () => {
  it("maps official names to plain ones and splits lists", () => {
    assert.equal(normalizeRegion("Korea Democratic People’s Republic of"), "North Korea");
    assert.equal(normalizeRegion("Brazil"), "Brazil");
    assert.deepEqual(splitRegionList("Brazil, Quebec and Russia"), ["Brazil", "Quebec", "Russia"]);
  });
});

describe("deriveStatus", () => {
  const instant = (iso: string) => parseIsoDate(iso)!;

  it("is open before an exact deadline and closed after it", () => {
    const closes = instant("2026-12-22T12:00:00-08:00");
    assert.equal(deriveStatus(undefined, closes, "2026-12-20T00:00:00Z").state, "open");
    assert.equal(deriveStatus(undefined, closes, "2026-12-23T00:00:00Z").state, "closed");
  });

  it("is upcoming before the opening", () => {
    const opens = instant("2027-01-01T00:00:00Z");
    const closes = instant("2027-02-01T00:00:00Z");
    assert.equal(deriveStatus(opens, closes, "2026-12-15T00:00:00Z").state, "upcoming");
  });

  it("does not guess near a date with no time or zone", () => {
    const closes = parseIsoDate("2027-01-30")!;
    assert.equal(deriveStatus(undefined, closes, "2027-01-10T00:00:00Z").state, "open");
    assert.equal(deriveStatus(undefined, closes, "2027-01-30T08:00:00Z").state, "unknown");
    assert.equal(deriveStatus(undefined, closes, "2027-02-05T00:00:00Z").state, "closed");
  });

  it("is unknown without a closing date", () => {
    assert.equal(deriveStatus(undefined, undefined, "2026-12-15T00:00:00Z").state, "unknown");
  });
});

describe("runner", () => {
  const RETRIEVED = "2026-12-15T10:00:00.000Z";
  const doc: SourceDocument = {
    url: "https://example.com/job",
    kind: "listing",
    title: "A job",
    text: "We need a backend engineer.\nMust know Python.",
    record: { salary: "100000", tags: ["python"] },
  };

  it("isolates a failing fact: it becomes unknown and the others still run", () => {
    const extractor = extractorFor()("test", {
      good: (ctx) => ctx.fact("ok", "high", [ctx.textEvidence(doc, "We need a backend engineer.")]),
      bad: () => {
        throw new Error("boom");
      },
      after: (ctx) => ctx.fact("still ran", "high", [ctx.textEvidence(doc, "Must know Python.")]),
    });

    const originalError = console.error;
    console.error = () => undefined;
    let facts: Record<string, MaybeFact<any>>;
    try {
      facts = runExtractor(extractor, { documents: [doc], retrievedAt: RETRIEVED, input: {} });
    } finally {
      console.error = originalError;
    }

    assert.equal(facts.good.status, "extracted");
    assert.equal(facts.bad.status, "unknown");
    assert.match(facts.bad.status === "unknown" ? facts.bad.reason : "", /could not read/);
    assert.equal(facts.after.status, "extracted");
  });

  it("lowers confidence when the quoted text is not on the page", () => {
    const extractor = extractorFor()("test", {
      invented: (ctx) =>
        ctx.fact("x", "high", [{ url: doc.url, page: "listing", excerpt: "This sentence is nowhere on the page at all." }]),
    });
    const { invented } = runExtractor(extractor, { documents: [doc], retrievedAt: RETRIEVED, input: {} }) as Record<string, MaybeFact<any>>;

    assert.ok("confidence" in invented, "expected an extracted fact");
    assert.equal(invented.confidence, "low");
    assert.match("note" in invented ? String(invented.note) : "", /could not be verified/);
  });

  it("lowers confidence when a fact has no evidence or points at an unread page", () => {
    const none = evidenceProblems(
      { status: "extracted", value: 1, confidence: "high", evidence: [], checkedAt: RETRIEVED },
      [doc],
    );
    assert.deepEqual(none, ["there is no evidence"]);

    const wrongPage = evidenceProblems(
      {
        status: "extracted", value: 1, confidence: "high", checkedAt: RETRIEVED,
        evidence: [{ url: "https://elsewhere.com/", page: "listing", excerpt: "anything at all here" }],
      },
      [doc],
    );
    assert.match(wrongPage[0] ?? "", /was not read/);
  });

  it("checks field evidence against the record", () => {
    const extractor = extractorFor()("test", {
      salary: (ctx) => ctx.fact(100000, "high", [ctx.fieldEvidence(doc, "salary")]),
      tampered: (ctx) =>
        ctx.fact(1, "high", [{ url: doc.url, page: "listing", excerpt: "salary: 999999", field: "salary" }]),
    });
    const facts: Record<string, MaybeFact<any>> = runExtractor(extractor, { documents: [doc], retrievedAt: RETRIEVED, input: {} });

    assert.equal(facts.salary.status === "unknown" ? "" : facts.salary.confidence, "high");
    assert.equal(facts.tampered.status === "unknown" ? "" : facts.tampered.confidence, "low");
  });

  it("leaves unknown facts alone and stamps every fact with the read time", () => {
    const extractor = extractorFor()("test", {
      missing: (ctx) => ctx.unknown("not there"),
      explicit: () => unknownFact("also not there", "wrong-time"),
    });
    const facts = runExtractor(extractor, { documents: [doc], retrievedAt: RETRIEVED, input: {} });

    assert.equal(facts.missing.checkedAt, RETRIEVED);
    assert.equal(facts.missing.status, "unknown");
  });

  it("lets a fact build on an earlier one", () => {
    const extractor = extractorFor()("test", {
      first: (ctx) => ctx.fact(2, "high", [ctx.textEvidence(doc, "Must know Python.")]),
      second: (ctx) => {
        const first = ctx.get<number>("first");
        return first && first.status !== "unknown"
          ? ctx.fact(first.value * 2, "high", first.evidence)
          : ctx.unknown("no first");
      },
    });
    const facts = runExtractor(extractor, { documents: [doc], retrievedAt: RETRIEVED, input: {} });

    assert.equal(facts.second.status === "unknown" ? null : facts.second.value, 4);
  });
});
