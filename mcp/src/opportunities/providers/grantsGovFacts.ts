import type { MaybeFact } from "../preparation/facts.js";
import { statusFromDates } from "../preparation/extraction/derived.js";
import { parseIsoDate } from "../preparation/extraction/dates.js";
import { parseMoney } from "../preparation/extraction/money.js";
import {
  extractorFor,
  runExtractor,
  type ExtractionContext,
  type FactsOf,
  type SourceDocument,
} from "../preparation/extraction/runner.js";
import { deriveStatus } from "../preparation/extraction/status.js";
import { htmlToText } from "../preparation/extraction/text.js";
import type { CompensationValue, DateValue, OpportunityState, StatusValue } from "../preparation/values.js";
import type { Opportunity } from "../types.js";

/**
 * Evidence-backed facts for a Grants.gov funding opportunity.
 *
 * The source is a structured API record, so facts cite the field they came
 * from. Grants.gov publishes the application requirements in a separate
 * funding announcement document that Route does not read yet, and the facts
 * say so instead of leaving it out.
 */

export interface ContactValue {
  name?: string;
  email?: string;
}

interface Input {
  none?: never;
}

type Ctx = ExtractionContext<Input>;

const LISTED_STATE: Record<string, OpportunityState> = {
  posted: "open",
  forecasted: "upcoming",
  closed: "closed",
  archived: "closed",
};

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(text).filter((v): v is string => v !== undefined) : [];
}

function dateFact(ctx: Ctx, field: string, label: string): MaybeFact<DateValue> {
  const doc = ctx.doc("api");
  const raw = text(ctx.field(doc, field));
  if (!doc || !raw) return ctx.unknown(`The listing gives no ${label}.`);

  const value = parseIsoDate(raw);
  if (!value) return ctx.unknown(`The ${label} is not in a form Route can read.`);

  return ctx.fact(value, "high", [ctx.fieldEvidence(doc, field)], {
    note: "Grants.gov gives a date with no time or time zone.",
  });
}

function stringListFact(ctx: Ctx, field: string, what: string): MaybeFact<string[]> {
  const doc = ctx.doc("api");
  const list = strings(ctx.field(doc, field));
  return doc && list.length > 0
    ? ctx.fact(list, "high", [ctx.fieldEvidence(doc, field)])
    : ctx.unknown(`The listing gives no ${what}.`);
}

export const grantsGovExtractor = extractorFor<Input>()("grantsgov", {
  name(ctx) {
    const doc = ctx.doc("api");
    const title = text(ctx.field(doc, "title"));
    return doc && title ? ctx.fact(title, "high", [ctx.fieldEvidence(doc, "title")]) : ctx.unknown("The listing has no title.");
  },

  opens: (ctx) => dateFact(ctx, "openDate", "opening date"),
  closes: (ctx) => dateFact(ctx, "closeDate", "closing date"),

  status(ctx): MaybeFact<StatusValue> {
    const doc = ctx.doc("api");
    const listed = text(ctx.field(doc, "status"))?.toLowerCase();
    const state = listed ? LISTED_STATE[listed] : undefined;

    // Without a listed status, work it out from the dates.
    if (!doc || !state) return statusFromDates(ctx);

    const opens = ctx.get<DateValue>("opens");
    const closes = ctx.get<DateValue>("closes");
    const derived = deriveStatus(
      opens && opens.status !== "unknown" ? opens.value : undefined,
      closes && closes.status !== "unknown" ? closes.value : undefined,
      ctx.checkedAt,
    );

    const evidence = [ctx.fieldEvidence(doc, "status")];

    // The listed status says open but the closing date has passed (or the reverse).
    if (derived.state !== "unknown" && derived.state !== state) {
      if (closes && closes.status !== "unknown") evidence.push(...closes.evidence);
      return ctx.fact<StatusValue>({ state, basis: "listed_status" }, "medium", evidence, {
        status: "conflicting",
        note: `Grants.gov lists this as "${listed}", but the dates suggest it is ${derived.state}. Check the listing.`,
      });
    }

    return ctx.fact<StatusValue>({ state, basis: "listed_status" }, "high", evidence);
  },

  applyUrl(ctx) {
    const doc = ctx.doc("api");
    const url = text(ctx.field(doc, "url"));
    return doc && url
      ? ctx.fact({ url }, "high", [ctx.fieldEvidence(doc, "url")], {
          note: "Applications are made through Grants.gov, starting from this listing page.",
        })
      : ctx.unknown("The listing has no link.");
  },

  compensation(ctx) {
    const doc = ctx.doc("api");
    if (!doc) return ctx.unknown("The listing was not read.");

    const options = { defaultCurrency: "USD", allowBare: true };
    const ceilingText = text(ctx.field(doc, "awardCeiling"));
    const floorText = text(ctx.field(doc, "awardFloor"));
    const max = ceilingText ? parseMoney(ceilingText, options)?.amount : undefined;
    const min = floorText ? parseMoney(floorText, options)?.amount : undefined;

    // Grants.gov lists zero when no amount is given.
    if ((max === undefined || max === 0) && (min === undefined || min === 0)) {
      return ctx.unknown("The listing gives no award amount.");
    }

    return ctx.fact<CompensationValue>(
      {
        kind: "award",
        ...(min ? { min } : {}),
        ...(max ? { max } : {}),
        currency: "USD",
        period: "one_time",
      },
      "high",
      [
        ...(ceilingText ? [ctx.fieldEvidence(doc, "awardCeiling")] : []),
        ...(floorText ? [ctx.fieldEvidence(doc, "awardFloor")] : []),
      ],
      { note: "Grants.gov lists US federal awards in US dollars. The amount is per award." },
    );
  },

  costSharing(ctx) {
    const doc = ctx.doc("api");
    const value = ctx.field(doc, "costSharing");
    return doc && typeof value === "boolean"
      ? ctx.fact({ required: value }, "high", [ctx.fieldEvidence(doc, "costSharing")])
      : ctx.unknown("The listing does not say whether cost sharing is required.");
  },

  allowedApplicants: (ctx) => stringListFact(ctx, "applicantTypes", "eligible applicant types"),
  fundingInstruments: (ctx) => stringListFact(ctx, "fundingInstruments", "funding instruments"),
  fundingCategories: (ctx) => stringListFact(ctx, "fundingCategories", "funding categories"),

  contact(ctx) {
    const doc = ctx.doc("api");
    const name = text(ctx.field(doc, "contactName"));
    const email = text(ctx.field(doc, "contactEmail"));
    if (!doc || (!name && !email)) return ctx.unknown("The listing gives no contact.");

    return ctx.fact<ContactValue>(
      { ...(name ? { name } : {}), ...(email ? { email } : {}) },
      "high",
      [...(name ? [ctx.fieldEvidence(doc, "contactName")] : []), ...(email ? [ctx.fieldEvidence(doc, "contactEmail")] : [])],
    );
  },

  requirements(ctx) {
    return ctx.unknown(
      "The application requirements are in the funding announcement document, which Route does not read yet. Check the listing before assuming there are none.",
    );
  },
});

export type GrantsGovFacts = FactsOf<typeof grantsGovExtractor>;
export const GRANTSGOV_FACT_KEYS = Object.keys(grantsGovExtractor.facts);

/** The source document for a Grants.gov opportunity. */
export function grantsGovDocuments(opportunity: Opportunity): SourceDocument[] {
  const m = opportunity.metadata ?? {};

  return [
    {
      url: opportunity.url,
      kind: "api",
      title: opportunity.title,
      text: htmlToText(opportunity.description ?? ""),
      record: {
        title: opportunity.title,
        url: opportunity.url,
        status: m.status,
        openDate: m.openDate,
        closeDate: opportunity.deadline,
        awardCeiling: m.awardCeiling,
        awardFloor: m.awardFloor,
        costSharing: m.costSharing,
        applicantTypes: m.applicantTypes,
        fundingInstruments: m.fundingInstruments,
        fundingCategories: m.fundingCategories,
        contactName: m.contactName,
        contactEmail: m.contactEmail,
      },
    },
  ];
}

export function extractGrantsGovFacts(opportunity: Opportunity, retrievedAt: string): GrantsGovFacts {
  return runExtractor(grantsGovExtractor, {
    documents: grantsGovDocuments(opportunity),
    retrievedAt,
    input: {},
  });
}
