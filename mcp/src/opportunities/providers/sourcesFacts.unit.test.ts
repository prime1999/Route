import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { MaybeFact } from "../preparation/facts.js";
import { SHARED_FACT_SCHEMAS } from "../preparation/vocabulary.js";
import { assertTrustContract } from "../../testing/trustContract.js";
import type { Opportunity } from "../types.js";
import { FACT_EXTRACTORS, UNIVERSAL_FACT_KEYS } from "./factExtractors.js";
import {
  GRANTSGOV_FACT_KEYS,
  extractGrantsGovFacts,
  grantsGovDocuments,
} from "./grantsGovFacts.js";
import { GrantsGovProvider } from "./grantsGov.js";
import {
  REMOTEOK_FACT_KEYS,
  extractRemoteOkFacts,
  remoteOkDocuments,
} from "./remoteOkFacts.js";
import { RemoteOkProvider } from "./remoteOk.js";

/**
 * Offline tests for the RemoteOK and Grants.gov extractors. Their fixtures
 * are synthetic, shaped like the providers' output (see __fixtures__).
 */

const fixture = (name: string): Opportunity => {
  const { _note, ...opportunity } = JSON.parse(
    readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8"),
  );
  return opportunity as Opportunity;
};

const RETRIEVED = "2026-12-14T19:00:00.000Z";

// A fact's value, failing the test if the fact is unknown.
function got<T = any>(fact: MaybeFact<unknown>): T {
  assert.notEqual(fact.status, "unknown", `expected a fact, got unknown`);
  return (fact as { value: T }).value;
}
const confidenceOf = (fact: MaybeFact<unknown>) => ("confidence" in fact ? fact.confidence : "");
const noteOf = (fact: MaybeFact<unknown>) => ("note" in fact ? String(fact.note) : "");

describe("RemoteOK facts", () => {
  const job = fixture("remoteok.job.json");
  const facts = extractRemoteOkFacts(job, RETRIEVED);

  it("meets the shared trust contract", () => {
    assertTrustContract({ facts, documents: remoteOkDocuments(job), retrievedAt: RETRIEVED, expectedKeys: REMOTEOK_FACT_KEYS });
  });

  it("reads the name, dates and apply link from the record, citing the field", () => {
    assert.equal(got(facts.name), "Senior Backend Engineer");
    assert.equal(got(facts.opens).iso, "2026-12-01T09:00:00+00:00");
    assert.equal(got(facts.closes).iso, "2027-01-15T00:00:00+00:00");
    assert.deepEqual(got(facts.applyUrl), { url: "https://remoteok.com/l/123" });

    const evidence = (facts.closes as any).evidence[0];
    assert.equal(evidence.field, "validThrough");
    assert.match(evidence.excerpt, /^validThrough: 2027-01-15/);
  });

  it("works out the status from the closing date and the read time", () => {
    assert.deepEqual(got(facts.status), { state: "open", basis: "dates" });
    const later = extractRemoteOkFacts(job, "2027-02-01T00:00:00.000Z");
    assert.deepEqual(got(later.status), { state: "closed", basis: "dates" });
  });

  it("reads the published salary with its currency and period", () => {
    assert.deepEqual(got(facts.compensation), { kind: "salary", min: 120000, max: 160000, currency: "USD", period: "year" });
    assert.equal(confidenceOf(facts.compensation), "high");
  });

  it("reads the employment type and tags, noting that tags are the poster's choice", () => {
    assert.deepEqual(got(facts.employmentType), ["FULL_TIME"]);
    assert.deepEqual(got(facts.skills), ["python", "backend", "postgres"]);
    assert.match(noteOf(facts.skills), /chosen by whoever posted/);
  });

  it("reads requirements and responsibilities from the description headings", () => {
    assert.deepEqual(got(facts.requirements), ["5+ years of Python", "Experience with PostgreSQL", "Comfortable working in English"]);
    assert.deepEqual(got(facts.responsibilities), ["Design and run payment services", "Mentor two engineers"]);
    assert.equal(confidenceOf(facts.requirements), "medium");
    assert.match(noteOf(facts.requirements), /may be incomplete/);
  });

  it("finds the location rules stated in the description", () => {
    const rules = got(facts.locationRules);
    assert.equal(rules.openWorldwide, false);
    assert.ok(rules.restrictions.some((r: string) => /US only/.test(r)));
    assert.ok(rules.restrictions.some((r: string) => /located in the United States or Canada/.test(r)));
  });

  describe("when the listing says little", () => {
    const bare: Opportunity = {
      ...job,
      description: "We need a developer. Join our team.",
      metadata: { tags: [] },
    };
    const sparse = extractRemoteOkFacts(bare, RETRIEVED);

    it("meets the trust contract, with unknown where nothing was given", () => {
      assertTrustContract({ facts: sparse, documents: remoteOkDocuments(bare), retrievedAt: RETRIEVED, expectedKeys: REMOTEOK_FACT_KEYS });
      for (const key of ["opens", "closes", "status", "compensation", "skills", "locationRules", "requirements", "responsibilities", "applyUrl", "employmentType"] as const) {
        assert.equal(sparse[key].status, "unknown", key);
      }
    });

    it("says a remote job can still restrict where you live", () => {
      const f = sparse.locationRules;
      assert.match(f.status === "unknown" ? f.reason : "", /can still restrict/);
    });

    it("does not invent a salary from zero values", () => {
      const zero = extractRemoteOkFacts({ ...bare, metadata: { salaryMin: 0, salaryMax: 0 } }, RETRIEVED);
      assert.equal(zero.compensation.status, "unknown");
    });
  });

  it("notes when only a salary range is given, with no currency or period", () => {
    const f = extractRemoteOkFacts({ ...job, metadata: { salaryMin: 90000, salaryMax: 110000 } }, RETRIEVED).compensation;
    assert.deepEqual(got(f), { kind: "salary", min: 90000, max: 110000 });
    assert.match(noteOf(f), /Do not assume/);
  });

  it("recognizes a role that is open worldwide", () => {
    const f = extractRemoteOkFacts({ ...job, description: "We hire worldwide and work asynchronously." }, RETRIEVED).locationRules;
    assert.equal(got(f).openWorldwide, true);
  });

  it("flows through the real provider into the prepare payload", async () => {
    const result = await new RemoteOkProvider().getPreparationContext(job);
    const prepared = result.preparation.facts as Record<string, MaybeFact<unknown>>;

    assert.equal(got(prepared.name), "Senior Backend Engineer");
    assert.equal(result.sourceContent?.[0]?.kind, "listing");
    // The description is shown as readable text, not HTML.
    assert.ok(!result.sourceContent?.[0]?.content.includes("<"));
    assert.match(result.sourceContent?.[0]?.content ?? "", /Requirements/);
    assert.equal(result.source.retrievedAt, prepared.name!.checkedAt);
  });
});

describe("Grants.gov facts", () => {
  const grant = fixture("grantsgov.opportunity.json");
  const facts = extractGrantsGovFacts(grant, RETRIEVED);

  it("meets the shared trust contract", () => {
    assertTrustContract({ facts, documents: grantsGovDocuments(grant), retrievedAt: RETRIEVED, expectedKeys: GRANTSGOV_FACT_KEYS });
  });

  it("reads the name and dates, noting that Grants.gov gives no time or zone", () => {
    assert.equal(got(facts.name), "Community Solar Pilot Program");
    assert.deepEqual(got(facts.opens), { local: "2026-11-01", timezone: "unknown" });
    assert.deepEqual(got(facts.closes), { local: "2027-01-30", timezone: "unknown" });
    assert.match(noteOf(facts.closes), /no time or time zone/);
  });

  it("takes the listed status and agrees with the dates", () => {
    assert.deepEqual(got(facts.status), { state: "open", basis: "listed_status" });
    assert.equal(facts.status.status, "extracted");
  });

  it("flags a listing that says posted after its closing date has passed", () => {
    const f = extractGrantsGovFacts(grant, "2027-03-01T00:00:00.000Z").status;
    assert.equal(f.status, "conflicting");
    assert.match(noteOf(f), /dates suggest it is closed/);
  });

  it("maps the other listed statuses", () => {
    const state = (status: string) => got(extractGrantsGovFacts({ ...grant, metadata: { ...grant.metadata, status } }, RETRIEVED).status).state;
    assert.equal(state("forecasted"), "upcoming");
    assert.equal(state("archived"), "closed");
  });

  it("works out the status from the dates when none is listed", () => {
    const f = extractGrantsGovFacts({ ...grant, metadata: { ...grant.metadata, status: undefined } }, RETRIEVED).status;
    assert.deepEqual(got(f), { state: "open", basis: "dates" });
  });

  it("reads the award range in US dollars", () => {
    assert.deepEqual(got(facts.compensation), { kind: "award", min: 100000, max: 500000, currency: "USD", period: "one_time" });
  });

  it("reads an award given as a bare number", () => {
    const f = extractGrantsGovFacts({ ...grant, metadata: { ...grant.metadata, awardCeiling: "500000", awardFloor: "0" } }, RETRIEVED).compensation;
    assert.deepEqual(got(f), { kind: "award", max: 500000, currency: "USD", period: "one_time" });
  });

  it("treats a zero award as no amount", () => {
    const f = extractGrantsGovFacts({ ...grant, metadata: { ...grant.metadata, awardCeiling: "0", awardFloor: "0" } }, RETRIEVED).compensation;
    assert.equal(f.status, "unknown");
  });

  it("reads who may apply, cost sharing, funding details and the contact", () => {
    assert.equal(got(facts.allowedApplicants).length, 2);
    assert.deepEqual(got(facts.costSharing), { required: false });
    assert.deepEqual(got(facts.fundingInstruments), ["Grant"]);
    assert.deepEqual(got(facts.fundingCategories), ["Energy"]);
    assert.deepEqual(got(facts.contact), { name: "Jane Doe", email: "jane.doe@example.gov" });
  });

  it("is honest that the application requirements are not read", () => {
    const f = facts.requirements;
    assert.equal(f.status, "unknown");
    assert.match(f.status === "unknown" ? f.reason : "", /funding announcement document/);
  });

  it("flows through the real provider into the prepare payload", async () => {
    const result = await new GrantsGovProvider().getPreparationContext(grant);
    const prepared = result.preparation.facts as Record<string, MaybeFact<unknown>>;

    assert.equal(got(prepared.name), "Community Solar Pilot Program");
    assert.equal(result.sourceContent?.[0]?.kind, "api");
    assert.ok(!result.sourceContent?.[0]?.content.includes("<"));
  });

  it("does not print a doubled dollar sign in the legacy award text", async () => {
    const result = await new GrantsGovProvider().getPreparationContext(grant);
    const text = JSON.stringify(result.preparation.constraints);
    assert.ok(!text.includes("$$"), text);
    assert.match(text, /\$500,000/);
  });
});

describe("one vocabulary across sources", () => {
  // Every registered source. A new extractor is picked up automatically.
  const extractors = Object.fromEntries(
    Object.entries(FACT_EXTRACTORS).map(([source, extractor]) => [source, Object.keys(extractor.facts)]),
  );

  it("registers every key that two or more sources report", () => {
    const counts = new Map<string, string[]>();
    for (const [source, keys] of Object.entries(extractors)) {
      for (const key of keys) counts.set(key, [...(counts.get(key) ?? []), source]);
    }

    for (const [key, sources] of counts) {
      if (sources.length >= 2) {
        assert.ok(key in SHARED_FACT_SCHEMAS, `"${key}" is reported by ${sources.join(" and ")} but is not in the shared vocabulary`);
      }
    }
  });

  it("every source reports the keys that apply to every opportunity", () => {
    for (const [source, keys] of Object.entries(extractors)) {
      for (const key of UNIVERSAL_FACT_KEYS) {
        assert.ok(keys.includes(key), `${source} is missing ${key}`);
      }
    }
  });

  it("gives the same shape for 'closes' whatever the source", () => {
    const job = extractRemoteOkFacts(fixture("remoteok.job.json"), RETRIEVED);
    const grant = extractGrantsGovFacts(fixture("grantsgov.opportunity.json"), RETRIEVED);

    for (const closes of [got(job.closes), got(grant.closes)]) {
      assert.deepEqual(SHARED_FACT_SCHEMAS.closes!.safeParse(closes).success, true);
      assert.equal(typeof closes.local, "string");
      assert.equal(typeof closes.timezone, "string");
    }
  });
});
