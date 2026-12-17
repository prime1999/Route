import type { MaybeFact } from "../preparation/facts.js";
import { statusFromDates } from "../preparation/extraction/derived.js";
import { parseIsoDate } from "../preparation/extraction/dates.js";
import {
  extractorFor,
  runExtractor,
  type ExtractionContext,
  type FactsOf,
  type SourceDocument,
} from "../preparation/extraction/runner.js";
import { htmlToText, itemsUnderHeading } from "../preparation/extraction/text.js";
import type { CompensationValue, DateValue } from "../preparation/values.js";
import type { Opportunity } from "../types.js";

/**
 * Evidence-backed facts for a Remote OK job.
 *
 * A job has one listing, so the source is one document: the structured
 * record the provider read from the posting, plus the description text.
 * Facts that come from the record cite the field. Facts read from the
 * description quote it.
 */

export interface LocationRulesValue {
  /** Sentences that restrict where the person may live or work. */
  restrictions: string[];
  /** True when the description says the role is open worldwide. */
  openWorldwide: boolean;
}

interface Input {
  /** Kept so the extractor's input type is explicit. */
  none?: never;
}

type Ctx = ExtractionContext<Input>;

const WORLDWIDE = /\b(?:worldwide|anywhere in the world|work from anywhere|globally remote)\b/i;

const RESTRICTIONS: RegExp[] = [
  /\b(?:US|USA|U\.S\.|United States|UK|EU|Europe|Canada|LATAM|APAC|EMEA)[- ](?:only|based|residents?)\b/i,
  /\b(?:must|need to|should|required to)\s+(?:be\s+)?(?:located|based|living|residing|reside|live)\s+in\b[^.;\n]*/i,
  /\b(?:overlap|work)\s+(?:with|within|in)\s+[^.\n]*\b(?:time ?zones?|hours)\b[^.\n]*/i,
];

const REQUIREMENTS_HEADING =
  /^(requirements?|qualifications?|what you['’]ll need|what we['’]re looking for|who you are|must[- ]haves?|you have|skills(?: and experience)?)\s*:?$/i;
const RESPONSIBILITIES_HEADING =
  /^(responsibilities|what you['’]ll do|what you will do|your role|the role|duties)\s*:?$/i;
const OTHER_HEADING =
  /^(benefits|perks|about (?:us|the (?:company|team|role))|how to apply|compensation|our stack|what we offer|why join us|nice[- ]to[- ]haves?|salary)\s*:?$/i;

/** Any heading that ends the list under another heading. */
const ANY_HEADING = new RegExp(
  [REQUIREMENTS_HEADING, RESPONSIBILITIES_HEADING, OTHER_HEADING].map((r) => r.source).join("|"),
  "i",
);

const PERIODS: Record<string, CompensationValue["period"]> = {
  YEAR: "year",
  MONTH: "month",
  WEEK: "week",
  DAY: "day",
  HOUR: "hour",
};

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function number(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
}

function dateFact(ctx: Ctx, field: string, label: string): MaybeFact<DateValue> {
  const doc = ctx.doc("listing");
  const raw = text(ctx.field(doc, field));
  if (!doc || !raw) return ctx.unknown(`The listing gives no ${label}.`);

  const value = parseIsoDate(raw);
  if (!value) return ctx.unknown(`The ${label} is not in a form Route can read.`);

  return ctx.fact(value, value.iso ? "high" : "medium", [ctx.fieldEvidence(doc, field)], {
    ...(value.iso ? {} : { note: "The listing gives no time or time zone." }),
  });
}

function compensationOf(ctx: Ctx): MaybeFact<CompensationValue> {
  const doc = ctx.doc("listing");
  if (!doc) return ctx.unknown("The listing was not read.");

  // The structured salary published with the posting.
  const salary = ctx.field(doc, "salary");
  if (salary && typeof salary === "object") {
    const s = salary as Record<string, unknown>;
    const v = (s.value && typeof s.value === "object" ? s.value : s) as Record<string, unknown>;
    const min = number(v.minValue) ?? number(v.value);
    const max = number(v.maxValue) ?? number(v.value);
    const currency = text(s.currency) ?? text(v.currency);
    const period = PERIODS[String(v.unitText ?? "").toUpperCase()];

    if (min !== undefined || max !== undefined) {
      return ctx.fact<CompensationValue>(
        { kind: "salary", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(currency ? { currency } : {}), ...(period ? { period } : {}) },
        currency && period ? "high" : "medium",
        [ctx.fieldEvidence(doc, "salary")],
        currency && period ? {} : { note: "The currency or pay period is not stated." },
      );
    }
  }

  // The salary range from the search listing.
  const min = number(ctx.field(doc, "salaryMin"));
  const max = number(ctx.field(doc, "salaryMax"));
  if (min !== undefined || max !== undefined) {
    return ctx.fact<CompensationValue>(
      { kind: "salary", ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) },
      "medium",
      [min !== undefined ? ctx.fieldEvidence(doc, "salaryMin") : ctx.fieldEvidence(doc, "salaryMax")],
      { note: "The listing gives numbers but not the currency or pay period. Do not assume them." },
    );
  }

  return ctx.unknown("No salary was published with this listing.");
}

function listUnder(ctx: Ctx, heading: RegExp, what: string): MaybeFact<string[]> {
  const doc = ctx.doc("listing");
  const found = itemsUnderHeading(ctx.lines(doc), heading, ANY_HEADING);

  if (!doc || !found || found.items.length === 0) {
    return ctx.unknown(`No ${what} section was found in the description.`);
  }

  return ctx.fact(found.items, "medium", [ctx.textEvidence(doc, [found.heading, ...found.raw])], {
    note: "Read from a heading in the free-text description, so it may be incomplete.",
  });
}

export const remoteOkExtractor = extractorFor<Input>()("remoteok", {
  name(ctx) {
    const doc = ctx.doc("listing");
    const title = text(ctx.field(doc, "title"));
    return doc && title ? ctx.fact(title, "high", [ctx.fieldEvidence(doc, "title")]) : ctx.unknown("The listing has no title.");
  },

  opens: (ctx) => dateFact(ctx, "publishedAt", "posting date"),
  closes: (ctx) => dateFact(ctx, "validThrough", "closing date"),
  status: (ctx) => statusFromDates(ctx),

  applyUrl(ctx) {
    const doc = ctx.doc("listing");
    const url = text(ctx.field(doc, "applyUrl"));
    if (!doc || !url || !/^https?:\/\//i.test(url)) {
      return ctx.unknown("The listing gives no application link. Use the listing page.");
    }
    return ctx.fact({ url }, "medium", [ctx.fieldEvidence(doc, "applyUrl")]);
  },

  employmentType(ctx) {
    const doc = ctx.doc("listing");
    const raw = ctx.field(doc, "employmentType");
    const types = (Array.isArray(raw) ? raw : [raw]).map(text).filter((t): t is string => t !== undefined);
    return doc && types.length > 0
      ? ctx.fact(types, "high", [ctx.fieldEvidence(doc, "employmentType")])
      : ctx.unknown("The listing does not state the employment type.");
  },

  compensation: (ctx) => compensationOf(ctx),

  skills(ctx) {
    const doc = ctx.doc("listing");
    const raw = ctx.field(doc, "tags");
    const tags = Array.isArray(raw) ? raw.map(text).filter((t): t is string => t !== undefined) : [];
    return doc && tags.length > 0
      ? ctx.fact(tags, "medium", [ctx.fieldEvidence(doc, "tags")], { note: "Tags are chosen by whoever posted the job." })
      : ctx.unknown("The listing has no tags.");
  },

  locationRules(ctx) {
    const doc = ctx.doc("listing");
    const lines = ctx.lines(doc);
    if (!doc || lines.length === 0) return ctx.unknown("The listing has no description to read.");

    const restrictions: string[] = [];
    for (const line of lines) {
      if (RESTRICTIONS.some((pattern) => pattern.test(line))) restrictions.push(line.slice(0, 240));
    }
    const worldwide = lines.find((line) => WORLDWIDE.test(line));

    if (restrictions.length === 0 && !worldwide) {
      return ctx.unknown(
        "The description states no location rule. A remote job can still restrict where you may live, so check the listing.",
      );
    }

    return ctx.fact<LocationRulesValue>(
      { restrictions, openWorldwide: worldwide !== undefined && restrictions.length === 0 },
      "medium",
      [ctx.textEvidence(doc, [...restrictions, ...(worldwide ? [worldwide.slice(0, 240)] : [])])],
      { note: "Found by matching phrases in the free-text description. It may be incomplete." },
    );
  },

  requirements: (ctx) => listUnder(ctx, REQUIREMENTS_HEADING, "requirements"),
  responsibilities: (ctx) => listUnder(ctx, RESPONSIBILITIES_HEADING, "responsibilities"),
});

export type RemoteOkFacts = FactsOf<typeof remoteOkExtractor>;
export const REMOTEOK_FACT_KEYS = Object.keys(remoteOkExtractor.facts);

/** The source document for a Remote OK job. */
export function remoteOkDocuments(opportunity: Opportunity): SourceDocument[] {
  const m = opportunity.metadata ?? {};

  return [
    {
      url: opportunity.url,
      kind: "listing",
      title: opportunity.title,
      text: htmlToText(opportunity.description ?? ""),
      record: {
        title: opportunity.title,
        publishedAt: m.publishedAt,
        validThrough: m.validThrough,
        employmentType: m.employmentType,
        salary: m.salary,
        salaryMin: m.salaryMin,
        salaryMax: m.salaryMax,
        tags: m.tags,
        applyUrl: m.applyUrl,
      },
    },
  ];
}

export function extractRemoteOkFacts(opportunity: Opportunity, retrievedAt: string): RemoteOkFacts {
  return runExtractor(remoteOkExtractor, {
    documents: remoteOkDocuments(opportunity),
    retrievedAt,
    input: {},
  });
}
