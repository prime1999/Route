import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { classifyPage } from "../preparation/facts.js";
import { preparedFactsSchema } from "../preparation/schema.js";
import { ianaZoneFor, toIsoWithOffset } from "../preparation/timezones.js";
import { assertTrustContract } from "../../testing/trustContract.js";
import { DEVPOST_FACT_KEYS, devpostDocuments, extractDevpostFacts, type FactsInput } from "./devpostFacts.js";

/**
 * These tests run offline against page text captured from a real Codegeist
 * 2026 prepare_opportunity result (see __fixtures__).
 */

const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

const OVERVIEW = "https://codegeist2026.devpost.com/";
const PAGE_TITLE =
  "Codegeist 2026: Build with context. Ship with confidence.: Build on Forge, extend Atlassian products, and turn connected context into powerful new apps for teams — win your share of $120K. - Devpost";
const RETRIEVED = "2026-12-14T19:21:47.530Z";
const SUBMISSION_URL =
  "https://devpost.com/submit-to/31572-codegeist-2026-build-with-context-ship-with-confidence/manage/submissions";

const overviewPage = { url: OVERVIEW, title: PAGE_TITLE, text: fixture("codegeist.overview.txt") };
const rulesPage = { url: `${OVERVIEW}rules`, title: PAGE_TITLE, text: fixture("codegeist.rules.txt") };
const datesPage = { url: `${OVERVIEW}details/dates`, title: PAGE_TITLE, text: fixture("codegeist.dates.txt") };
const eligibility = JSON.parse(fixture("codegeist.eligibility.json"));

function build(overrides: Partial<FactsInput> = {}) {
  return extractDevpostFacts({
    pages: [overviewPage, rulesPage, datesPage],
    overviewUrl: OVERVIEW,
    eligibility,
    importantDates: [{ label: "Deadline", value: "Dec 22, 2026" }],
    submissionUrl: SUBMISSION_URL,
    retrievedAt: RETRIEVED,
    ...overrides,
  });
}

// The confidence of a fact, or "" for an unknown one.
function confidenceOf(fact: object): string {
  return "confidence" in fact ? String((fact as { confidence: string }).confidence) : "";
}

// Narrow a MaybeFact to its extracted or conflicting form for readable tests.
function got<T>(fact: { status: string; value: T | null }): T {
  assert.notEqual(fact.status, "unknown", "expected a fact, got unknown");
  return fact.value as T;
}

describe("time zones", () => {
  it("applies the right Pacific offset for winter and summer dates", () => {
    const la = ianaZoneFor("Pacific Time")!;
    assert.equal(toIsoWithOffset({ year: 2026, month: 12, day: 22, hour: 12, minute: 0 }, la), "2026-12-22T12:00:00-08:00");
    assert.equal(toIsoWithOffset({ year: 2026, month: 10, day: 27, hour: 9, minute: 0 }, la), "2026-10-27T09:00:00-07:00");
  });

  it("recognizes common zone names and abbreviations", () => {
    assert.equal(ianaZoneFor("Pacific Time"), "America/Los_Angeles");
    assert.equal(ianaZoneFor("PST"), "America/Los_Angeles");
    assert.equal(ianaZoneFor("Eastern Standard Time"), "America/New_York");
    assert.equal(ianaZoneFor("UTC"), "UTC");
    assert.equal(ianaZoneFor("Mars Time"), undefined);
  });
});

describe("classifyPage", () => {
  it("labels pages by their role", () => {
    assert.equal(classifyPage(OVERVIEW, OVERVIEW), "overview");
    assert.equal(classifyPage(`${OVERVIEW}rules`, OVERVIEW), "rules");
    assert.equal(classifyPage(`${OVERVIEW}resources`, OVERVIEW), "resources");
    assert.equal(classifyPage(`${OVERVIEW}updates`, OVERVIEW), "updates");
    assert.equal(classifyPage(`${OVERVIEW}updates/48255-forge-reminder`, OVERVIEW), "update");
    assert.equal(classifyPage(`${OVERVIEW}details/dates`, OVERVIEW), "dates");
    assert.equal(classifyPage("https://example.com/x", OVERVIEW), "other");
  });
});

describe("Codegeist facts", () => {
  const facts = build();

  it("gives a clean name", () => {
    assert.equal(got(facts.name), "Codegeist 2026: Build with context. Ship with confidence.");
  });

  it("gives the deadline as an ISO time with its offset, backed by two pages", () => {
    const f = facts.closes;
    assert.equal(got(f).iso, "2026-12-22T12:00:00-08:00");
    assert.equal(got(f).timezone, "Pacific Time");
    assert.equal(f.status, "extracted");
    assert.equal("evidence" in f ? f.evidence.length : 0, 2);
  });

  it("flags the 9:00 vs 9:15 disagreement instead of hiding it", () => {
    const f = facts.opens;
    assert.equal(f.status, "conflicting");
    assert.equal(got(f).iso, "2026-10-27T09:00:00-07:00");
    if (f.status === "conflicting") {
      assert.ok(f.evidence.some((e) => e.page === "rules"));
      assert.ok(f.evidence.some((e) => e.page === "dates" && /9:15am/.test(e.excerpt)));
      assert.match(f.note ?? "", /official rules/);
    }
  });

  it("reads the judging period and the approximate winners date", () => {
    assert.equal(got(facts.judgingPeriod).start.iso, "2027-01-05T13:00:00-08:00");
    assert.equal(got(facts.judgingPeriod).end.iso, "2027-02-03T17:00:00-08:00");
    assert.equal(got(facts.winnersAnnounced).iso, "2027-02-15T09:00:00-08:00");
    assert.equal(got(facts.winnersAnnounced).approximate, true);
    assert.equal(facts.winnersAnnounced.status, "extracted"); // the dates page agrees
  });

  it("knows the age rule but not the number", () => {
    assert.deepEqual(got(facts.ageRequirement), { kind: "age_of_majority", years: null });
  });

  it("lists who may enter", () => {
    assert.deepEqual(got(facts.allowedApplicants), ["individual", "team", "organization"]);
  });

  it("lists the excluded regions and says the list is not complete", () => {
    const value = got(facts.excludedRegions);
    assert.deepEqual(value.regions, [
      "Belarus", "Brazil", "Crimea", "Cuba", "Iran", "Myanmar", "North Korea", "Quebec", "Russia", "Sudan", "Syria",
    ]);
    assert.equal(value.complete, false);
    assert.match(value.additionalRule ?? "", /Office of Foreign Assets Control/);
    assert.equal(confidenceOf(facts.excludedRegions), "high");
  });

  it("extracts the categories", () => {
    assert.deepEqual(got(facts.categories).map((c) => c.name), [
      "Apps for Software Teams", "Apps for Business Teams", "Apps for Specialized Industries",
    ]);
  });

  it("extracts each bonus prize with its conditions and module names", () => {
    const bonus = got(facts.bonusPrizeConditions);
    assert.equal(bonus.length, 4);
    assert.equal(bonus[0]!.name, "Best Agents - Rovo/Assignable agents");
    assert.equal(bonus[0]!.amount, 1500);
    assert.equal(bonus[0]!.winners, 6);
    assert.deepEqual(bonus[0]!.modules, ["rovo:agent", "rovo:agentConnector", "rovo:skill", "rovo:action"]);
    assert.match(bonus[3]!.condition, /published to the Marketplace/);
  });

  it("extracts the five submission deliverables", () => {
    assert.deepEqual(got(facts.deliverables).map((d) => d.name), [
      "Access", "Demo Video", "Category", "Explanation", "Submit",
    ]);
  });

  it("reads the demo video rules", () => {
    assert.deepEqual(got(facts.demoVideo), { maxMinutes: 5, platform: "YouTube", mustBePublic: true });
  });

  it("extracts every prize tier and checks the total", () => {
    const value = got(facts.prizes);
    assert.equal(value.prizes.length, 8);

    const first = value.prizes[0]!;
    assert.equal(first.name, "1st Place");
    assert.equal(first.amount, 15000);
    assert.equal(first.winners, 3);
    assert.equal(first.currency, "USD");
    assert.equal(first.extras.length, 4);

    const participation = value.prizes[7]!;
    assert.equal(participation.name, "Participation Prize");
    assert.equal(participation.winners, 300);
    assert.equal(participation.amount, undefined);

    assert.equal(value.statedTotal, "$120,000+");
    assert.equal(value.computedCashUsd, 120000);
    assert.equal(value.matchesStatedTotal, true);
  });

  it("extracts the five judging criteria at 20% each", () => {
    const value = got(facts.judgingCriteria);
    assert.deepEqual(value.criteria.map((c) => [c.name, c.weightPercent]), [
      ["Technological Implementation", 20],
      ["Design", 20],
      ["Potential Impact", 20],
      ["Innovation/Idea", 20],
      ["Presentation", 20],
    ]);
    assert.equal(value.weightsSumTo100, true);
    assert.match(value.criteria[0]!.question, /non-trivial implementation/);
  });

  it("extracts the two judging stages", () => {
    const stages = got(facts.judgingStages);
    assert.deepEqual(stages.map((s) => [s.name, s.type]), [["Stage One", "pass_fail"], ["Stage Two", "scored"]]);
  });

  it("meets the shared trust contract", () => {
    assertTrustContract({
      facts,
      documents: devpostDocuments({ pages: [overviewPage, rulesPage, datesPage], overviewUrl: OVERVIEW }),
      retrievedAt: RETRIEVED,
      expectedKeys: DEVPOST_FACT_KEYS,
    });
  });

  it("works out that it is open from the dates and the time they were read", () => {
    assert.deepEqual(got(facts.status), { state: "open", basis: "dates" });
  });

  it("says it is closed once the deadline has passed", () => {
    const f = build({ retrievedAt: "2027-01-10T00:00:00.000Z" }).status;
    assert.deepEqual(got(f), { state: "closed", basis: "dates" });
  });

  it("says it is upcoming before it opens", () => {
    const f = build({ retrievedAt: "2026-10-01T00:00:00.000Z" }).status;
    assert.deepEqual(got(f), { state: "upcoming", basis: "dates" });
  });

  it("says the status is unknown when the deadline is unknown", () => {
    assert.equal(build({ pages: [], importantDates: [] }).status.status, "unknown");
  });

  it("gives the submission link, noting that it needs a login", () => {
    const f = facts.applyUrl;
    assert.deepEqual(got(f), { url: SUBMISSION_URL });
    assert.match("note" in f ? String(f.note) : "", /login/);
  });
});

describe("contract", () => {
  it("produces facts that satisfy the published schema", () => {
    assert.doesNotThrow(() => preparedFactsSchema.parse(build()));
    assert.doesNotThrow(() => preparedFactsSchema.parse(build({ pages: [] })));
  });

  it("still meets the trust contract when nothing could be read", () => {
    assertTrustContract({
      facts: build({ pages: [], importantDates: [], submissionUrl: undefined }),
      documents: [],
      retrievedAt: RETRIEVED,
      expectedKeys: DEVPOST_FACT_KEYS,
    });
  });
});

describe("unknown is a valid answer", () => {
  it("reports every fact as unknown, with a reason, when no pages were read", () => {
    const facts = build({ pages: [], importantDates: [] });

    for (const [key, fact] of Object.entries(facts)) {
      assert.equal(fact.status, "unknown", key);
      assert.equal(fact.value, null, key);
      assert.ok("reason" in fact && fact.reason.length > 0, key);
    }
  });

  it("does not invent times when the rules page is missing", () => {
    const facts = build({ pages: [overviewPage] });

    assert.equal(facts.opens.status, "unknown");
    assert.equal(facts.judgingPeriod.status, "unknown");
    assert.equal(facts.winnersAnnounced.status, "unknown");

    // The overview still yields a date-only deadline, with its limits stated.
    const deadline = facts.closes;
    assert.equal(deadline.status, "extracted");
    assert.equal(got(deadline).local, "2026-12-22");
    assert.equal(got(deadline).iso, undefined);
    assert.equal(confidenceOf(deadline), "low");

    // Overview-only facts are still found.
    assert.equal(facts.prizes.status, "extracted");
    assert.equal(facts.judgingCriteria.status, "extracted");
    // Rules-only facts are unknown.
    assert.equal(facts.judgingStages.status, "unknown");
    assert.equal(facts.allowedApplicants.status, "unknown");
  });

  it("reports a section that is absent as unknown, not empty", () => {
    const trimmed = { ...overviewPage, text: overviewPage.text.split("Judging Criteria")[0]! };
    const facts = build({ pages: [trimmed, rulesPage, datesPage] });

    assert.equal(facts.judgingCriteria.status, "unknown");
    assert.equal(facts.prizes.status, "extracted");
  });

  it("only half-trusts an excluded-regions list from one page", () => {
    const facts = build({ pages: [overviewPage, datesPage] });
    const f = facts.excludedRegions;

    assert.equal(f.status, "extracted");
    assert.equal(confidenceOf(f), "medium");
    assert.equal(got(f).complete, false);
  });

  it("flags prizes that do not add up to the advertised total", () => {
    const edited = { ...overviewPage, text: overviewPage.text.replace("$120,000+ in prizes", "$150,000+ in prizes") };
    const f = build({ pages: [edited, rulesPage, datesPage] }).prizes;

    assert.equal(got(f).matchesStatedTotal, false);
    assert.match("note" in f ? String(f.note) : "", /do not add up/);
  });
});
