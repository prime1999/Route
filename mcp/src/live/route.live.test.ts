/**
 * Live checks for Route. These call real sites, so they need an internet
 * connection and can change as those sites change.
 *
 *   npm run test:live
 *
 * Environment variables
 *
 *   ROUTE_URL                 Test a running server instead of running Route
 *                             in this process, e.g. https://route-qu7b.onrender.com
 *   ROUTE_TEST_DEVPOST_URL    The Devpost hackathon to prepare
 *                             (default: the Codegeist 2026 listing)
 *   ROUTE_TEST_REMOTEOK_URL   A RemoteOK job to check (optional)
 *   ROUTE_TEST_GRANTSGOV_URL  A Grants.gov opportunity to check (optional)
 *
 * Tests marked "todo" describe behavior Route does not have yet. They run
 * and report, but never fail the suite. When one starts passing, remove its
 * todo flag so it protects that behavior from then on.
 *
 * The facts tests check the evidence-backed facts: every extracted fact must
 * carry evidence, a confidence level and a check time, and a fact Route could
 * not establish must be reported as unknown with a reason.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { callTool, connectRoute, type RouteConnection, type ToolOutput } from "../testing/routeClient.js";

const DEVPOST_URL = process.env.ROUTE_TEST_DEVPOST_URL ?? "https://codegeist2026.devpost.com/";

describe("Route live checks", () => {
  let route: RouteConnection;
  let excerpt: ToolOutput;
  let full: ToolOutput;

  before(async () => {
    route = await connectRoute(process.env.ROUTE_URL);
    console.log(`Testing: ${route.target}`);
    console.log(`Preparing: ${DEVPOST_URL}`);

    // Two prepare calls cover every prepare test below. Each one crawls
    // several pages, so the results are fetched once and shared.
    excerpt = await callTool(route.client, "prepare_opportunity", { url: DEVPOST_URL });
    full = await callTool(route.client, "prepare_opportunity", { url: DEVPOST_URL, sourceContent: "full" });
  });

  after(async () => {
    await route?.close();
  });

  describe("server", () => {
    it("lists the six tools", async () => {
      const { tools } = await route.client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name).sort(),
        ["get_opportunity", "get_saved_opportunities", "health_check", "prepare_opportunity", "save_opportunity", "search_opportunities"],
      );
    });

    it("answers health_check", async () => {
      const out = await callTool(route.client, "health_check");
      assert.equal(out.isError, false);
      assert.match(out.text, /running/i);
    });

    it("rejects a malformed URL with a clear message", async () => {
      const out = await callTool(route.client, "prepare_opportunity", { url: "[Devpost](https://x.devpost.com/)" });
      assert.equal(out.isError, true);
      assert.match(out.text, /full web address/i);
    });
  });

  describe("search_opportunities", () => {
    it("returns hackathons", async () => {
      const out = await callTool(route.client, "search_opportunities", { type: "hackathon", limit: 5 });
      assert.equal(out.isError, false, out.text);
      assert.ok(out.json.opportunities.length > 0, "expected at least one hackathon");
      assert.ok(out.json.opportunities.every((o: any) => o.type === "hackathon"));
    });

    it("returns jobs when asked for jobs", async () => {
      const out = await callTool(route.client, "search_opportunities", { type: "job", limit: 5 });
      assert.equal(out.isError, false, out.text);
      assert.ok(out.json.opportunities.length > 0, "expected at least one job");
    });
  });

  describe("prepare_opportunity (default excerpt)", () => {
    it("succeeds", () => {
      assert.equal(excerpt.isError, false, excerpt.text);
      assert.ok(excerpt.json, "expected JSON");
    });

    it("identifies the opportunity", () => {
      const o = excerpt.json.opportunity;
      assert.equal(o.type, "hackathon");
      assert.equal(o.source, "devpost");
      assert.ok(o.organization);
      assert.ok(o.deadline);
    });

    it("keeps the untrusted-content notice", () => {
      assert.ok(excerpt.json.notice);
    });

    it("extracts eligibility, including the excluded regions", () => {
      const text = JSON.stringify(excerpt.json.preparation.eligibility ?? []);
      assert.match(text, /age of majority/i);
      assert.match(text, /Brazil/);
      assert.match(text, /Quebec/);
    });

    it("finds the submission link", () => {
      assert.match(excerpt.json.preparation.submission?.submissionUrl ?? "", /devpost\.com\/submit-to\//);
    });

    it("includes several source pages including the rules", () => {
      const urls: string[] = excerpt.json.sourceContent.map((p: any) => p.url);
      assert.ok(urls.length >= 2);
      assert.ok(urls.some((u) => /\/rules/.test(u)), `no rules page in ${urls.join(", ")}`);
    });

    it("says which pages were cut, with their original length", () => {
      for (const page of excerpt.json.sourceContent) {
        assert.equal(typeof page.truncated, "boolean");
        assert.equal(typeof page.originalLength, "number");
        if (page.truncated) assert.ok(page.originalLength > page.content.length - 20);
      }
    });
  });

  describe("prepare_opportunity (sourceContent: full)", () => {
    it("succeeds", () => {
      assert.equal(full.isError, false, full.text);
    });

    it("returns far more page text than the excerpt", () => {
      const total = (r: ToolOutput) => r.json.sourceContent.reduce((n: number, p: any) => n + p.content.length, 0);
      assert.ok(total(full) > total(excerpt) * 2, `full ${total(full)} vs excerpt ${total(excerpt)}`);
    });

    it("includes the dates in the rules page", () => {
      const rules = full.json.sourceContent.find((p: any) => /\/rules/.test(p.url));
      assert.ok(rules, "rules page missing");
      assert.match(rules.content, /Judging Period/);
      assert.equal(rules.truncated, false);
    });

    it("reports any page it had to leave out", () => {
      for (const page of full.json.omittedSources ?? []) {
        assert.ok(page.url);
        assert.equal(typeof page.originalLength, "number");
      }
    });
  });

  describe("prepare_opportunity facts", () => {
    const facts = () => excerpt.json.preparation.facts as Record<string, any>;
    const isCodegeist = DEVPOST_URL.includes("codegeist2026");
    const codegeistOnly = { skip: isCodegeist ? false : "checks values specific to the Codegeist listing" };

    it("includes the expected facts, each with a status", () => {
      const keys = [
        "name", "opens", "closes", "status", "applyUrl", "judgingPeriod", "winnersAnnounced",
        "ageRequirement", "allowedApplicants", "excludedRegions", "categories", "bonusPrizeConditions",
        "deliverables", "demoVideo", "prizes", "judgingCriteria", "judgingStages",
      ];
      for (const key of keys) {
        assert.ok(facts()[key], `missing fact: ${key}`);
        assert.ok(["extracted", "conflicting", "unknown"].includes(facts()[key].status), key);
      }
    });

    it("backs every extracted fact with evidence, confidence and a check time", () => {
      for (const [key, fact] of Object.entries(facts())) {
        assert.ok(fact.checkedAt, `${key}: no checkedAt`);
        if (fact.status === "unknown") {
          assert.equal(fact.value, null, key);
          assert.ok(fact.reason, `${key}: unknown without a reason`);
        } else {
          assert.ok(fact.evidence.length > 0, `${key}: no evidence`);
          assert.ok(["high", "medium", "low"].includes(fact.confidence), key);
          for (const e of fact.evidence) assert.ok(e.url && e.excerpt, `${key}: incomplete evidence`);
        }
      }
    });

    it("labels each source page with its kind", () => {
      for (const page of excerpt.json.sourceContent) {
        assert.ok(["overview", "rules", "resources", "updates", "update", "dates", "other"].includes(page.kind), page.url);
      }
    });

    it("gives a clean name", codegeistOnly, () => {
      assert.equal(facts().name.value, "Codegeist 2026: Build with context. Ship with confidence.");
    });

    it("gives the deadline as an ISO time with its offset", codegeistOnly, () => {
      assert.equal(facts().closes.value.iso, "2026-12-22T12:00:00-08:00");
    });

    it("lists the excluded regions and says the list is not complete", codegeistOnly, () => {
      const v = facts().excludedRegions.value;
      for (const region of ["Brazil", "Quebec", "Russia", "Cuba", "Iran", "North Korea", "Syria"]) {
        assert.ok(v.regions.includes(region), `missing ${region}`);
      }
      assert.equal(v.complete, false);
    });

    it("extracts the prize tiers and checks them against the advertised total", codegeistOnly, () => {
      const v = facts().prizes.value;
      assert.equal(v.prizes.length, 8);
      assert.equal(v.computedCashUsd, 120000);
      assert.equal(v.matchesStatedTotal, true);
    });

    it("extracts the five judging criteria", codegeistOnly, () => {
      const v = facts().judgingCriteria.value;
      assert.equal(v.criteria.length, 5);
      assert.equal(v.weightsSumTo100, true);
    });

    it("extracts the submission deliverables and the demo video rule", codegeistOnly, () => {
      assert.ok(facts().deliverables.value.length >= 5);
      assert.equal(facts().demoVideo.value.maxMinutes, 5);
    });

    it("extracts the judging stages", codegeistOnly, () => {
      assert.deepEqual(facts().judgingStages.value.map((s: any) => s.type), ["pass_fail", "scored"]);
    });
  });

  // Set ROUTE_TEST_REMOTEOK_URL and ROUTE_TEST_GRANTSGOV_URL to a real listing
  // from each source to run these. Any new source can be added the same way.
  const OTHER_SOURCES: Array<[string, string | undefined]> = [
    ["RemoteOK", process.env.ROUTE_TEST_REMOTEOK_URL],
    ["Grants.gov", process.env.ROUTE_TEST_GRANTSGOV_URL],
  ];

  for (const [label, url] of OTHER_SOURCES) {
    describe(`${label} facts`, { skip: url ? false : "no test URL set" }, () => {
      let result: ToolOutput;

      before(async () => {
        result = await callTool(route.client, "prepare_opportunity", { url: url! });
      });

      it("succeeds and returns facts", () => {
        assert.equal(result.isError, false, result.text);
        assert.ok(result.json.preparation.facts);
      });

      it("reports the facts that apply to every opportunity", () => {
        for (const key of ["name", "opens", "closes", "status", "applyUrl"]) {
          assert.ok(result.json.preparation.facts[key], `missing fact: ${key}`);
        }
      });

      it("meets the trust contract: evidence, confidence, check time, reasons for unknown", () => {
        for (const [key, fact] of Object.entries<any>(result.json.preparation.facts)) {
          assert.ok(fact.checkedAt, `${key}: no checkedAt`);
          if (fact.status === "unknown") {
            assert.equal(fact.value, null, key);
            assert.ok(fact.reason, `${key}: unknown without a reason`);
          } else {
            assert.ok(fact.evidence.length > 0, `${key}: no evidence`);
            assert.ok(["high", "medium", "low"].includes(fact.confidence), key);
          }
        }
      });
    });
  }

  describe("known gaps (todo)", () => {
    it("lists the themes", { todo: "metadata.themes is empty" }, () => {
      assert.ok(excerpt.json.opportunity.metadata.themes.length > 0);
    });

    it("converts relative dates in update posts using the retrieval time", { todo: "updates still say '3 days ago'" }, () => {
      const updates = excerpt.json.sourceContent.filter((p: any) => p.kind === "update" || p.kind === "updates");
      assert.ok(updates.every((p: any) => !/\b\d+ days? ago\b/.test(p.content)));
    });

    it("has a verify-now check that re-reads the source", { todo: "not built yet" }, async () => {
      const { tools } = await route.client.listTools();
      assert.ok(tools.some((t) => t.name === "verify_opportunity"));
    });
  });
});
