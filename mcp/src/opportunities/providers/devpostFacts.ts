import { classifyPage, type MaybeFact } from "../preparation/facts.js";
import { statusFromDates } from "../preparation/extraction/derived.js";
import { parseDateOnlyText, parseLongDateTimes, hour24 } from "../preparation/extraction/dates.js";
import { normalizeRegion, splitRegionList } from "../preparation/extraction/regions.js";
import {
  extractorFor,
  runExtractor,
  type ExtractionContext,
  type FactsOf,
  type SourceDocument,
} from "../preparation/extraction/runner.js";
import { indexOfLine, sectionAfter } from "../preparation/extraction/text.js";
import { ianaZoneFor, monthNumber, toEpochMs } from "../preparation/timezones.js";
import type {
  AgeRequirementValue,
  DateRangeValue,
  DateValue,
  ExcludedRegionsValue,
} from "../preparation/values.js";

/**
 * Evidence-backed facts for a Devpost hackathon.
 *
 * This file holds only what is specific to Devpost: where its facts sit on
 * its pages and how it words them. Reading, evidence, confidence, unknown
 * handling and the status fact come from the shared extraction layer.
 *
 * Everything is read directly from page text, with no model-generated
 * content. A fact that cannot be established is reported as unknown.
 */

// ---------- Devpost-specific value types ----------

export interface PrizeValue {
  name: string;
  /** Cash amount per winner, when the prize is cash. */
  amount?: number;
  currency?: "USD";
  winners?: number;
  /** Other benefits listed with the prize. */
  extras: string[];
}

export interface PrizesValue {
  prizes: PrizeValue[];
  /** The total the listing advertises, as written, e.g. "$120,000+". */
  statedTotal?: string;
  statedTotalAmount?: number;
  /** The sum of cash amount x winners across the listed prizes. */
  computedCashUsd: number;
  matchesStatedTotal?: boolean;
}

export interface CriterionValue {
  name: string;
  weightPercent: number;
  question: string;
}

export interface JudgingCriteriaValue {
  criteria: CriterionValue[];
  weightsSumTo100: boolean;
}

export interface JudgingStageValue {
  name: string;
  type: "pass_fail" | "scored";
  description: string;
}

export interface DeliverableValue {
  name: string;
  description: string;
}

export interface DemoVideoValue {
  maxMinutes?: number;
  platform?: string;
  mustBePublic?: boolean;
}

export interface CategoryValue {
  name: string;
  description?: string;
}

export interface BonusPrizeConditionValue {
  name: string;
  amount?: number;
  winners?: number;
  condition: string;
  /** Technical module names the condition mentions, e.g. rovo:agent. */
  modules: string[];
}

// ---------- input ----------

export interface FactsInput {
  pages: Array<{ url: string; title?: string; text: string }>;
  overviewUrl: string;
  /** The structured eligibility items already extracted from the overview. */
  eligibility?: Array<{ title: string; description?: string }>;
  importantDates?: Array<{ label: string; value: string }>;
  /** The submission link found on the overview. */
  submissionUrl?: string;
  /** ISO time the pages were read. */
  retrievedAt: string;
}

interface DevpostInput {
  overviewUrl: string;
  eligibility: NonNullable<FactsInput["eligibility"]>;
  importantDates: NonNullable<FactsInput["importantDates"]>;
  submissionUrl?: string;
}

type Ctx = ExtractionContext<DevpostInput>;

/** The overview's header panels are not part of the page text. */
const ELIGIBILITY_PANEL = "'Who can participate' panel in the page header";
const SUBMISSION_LINK = "submission link in the page header";

// ---------- dates ----------

const DATES_PAGE_DATETIME = /([A-Za-z]+)\s+(\d{1,2})\s+at\s+(\d{1,2}):(\d{2})\s*([ap]m)\s+[A-Za-z]{2,4}/i;

interface PageDate {
  text: string;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function parseDatesPageLine(line: string | undefined): PageDate | undefined {
  const m = line ? DATES_PAGE_DATETIME.exec(line) : null;
  const month = m ? monthNumber(m[1]!) : undefined;
  if (!line || !m || !month) return undefined;

  return { text: line, month, day: Number(m[2]), hour: hour24(Number(m[3]), m[5]!), minute: Number(m[4]) };
}

function rulesLine(lines: string[], label: string): string | undefined {
  const prefix = `${label.toLowerCase()}:`;
  return lines.find((line) => line.toLowerCase().startsWith(prefix));
}

/** Everything read from the rules and dates pages, shared by the date facts. */
function readDates(ctx: Ctx) {
  const rules = ctx.doc("rules");
  const dates = ctx.doc("dates");
  const rulesLines = ctx.lines(rules);
  const datesLines = ctx.lines(dates);

  const submissionLine = rulesLine(rulesLines, "Submission Period");
  const judgingLine = rulesLine(rulesLines, "Judging Period");
  const winnersLine = rulesLine(rulesLines, "Winners Announced");

  const s = indexOfLine(datesLines, "Submissions");
  const w = indexOfLine(datesLines, "Winners Announced");

  return {
    rules,
    dates,
    submissionLine,
    judgingLine,
    winnersLine,
    submission: submissionLine ? parseLongDateTimes(submissionLine) : [],
    judging: judgingLine ? parseLongDateTimes(judgingLine) : [],
    winners: winnersLine ? parseLongDateTimes(winnersLine) : [],
    opensPage: s >= 0 ? parseDatesPageLine(datesLines[s + 1]) : undefined,
    closesPage: s >= 0 ? parseDatesPageLine(datesLines[s + 2]) : undefined,
    winnersPage: w >= 0 ? parseDatesPageLine(datesLines[w + 1]) : undefined,
  };
}

/** A date from the rules, checked against the dates page. */
function dateFact(
  ctx: Ctx,
  value: DateValue,
  rulesLineText: string,
  pageDate: PageDate | undefined,
): MaybeFact<DateValue> {
  const { rules, dates } = ctx.once("dates", () => readDates(ctx));
  const evidence = [ctx.textEvidence(rules!, rulesLineText)];

  const zone = ianaZoneFor(value.timezone);
  let comparison: "agree" | "differ" | undefined;

  if (pageDate && dates && zone && value.iso) {
    const year = Number(value.local.slice(0, 4));
    const pageInstant = toEpochMs(
      { year, month: pageDate.month, day: pageDate.day, hour: pageDate.hour, minute: pageDate.minute },
      zone,
    );
    comparison = pageInstant === Date.parse(value.iso) ? "agree" : "differ";
    evidence.push(ctx.textEvidence(dates, pageDate.text));
  }

  if (comparison === "differ" && pageDate) {
    return ctx.fact(value, "medium", evidence, {
      status: "conflicting",
      note:
        `The dates page shows "${pageDate.text}" but the official rules show a different time. ` +
        "The value is taken from the official rules. Check the Devpost page before relying on it.",
    });
  }

  return ctx.fact(value, "high", evidence, {
    ...(value.approximate ? { note: "The source says 'on or around'." } : {}),
  });
}

/** Fallback: the date-only deadline from the overview, with its limits stated. */
function closesFromOverview(ctx: Ctx): MaybeFact<DateValue> | undefined {
  const deadline = ctx.input.importantDates.find((d) => /deadline/i.test(d.label));
  const overview = ctx.doc("overview");
  const value = deadline ? parseDateOnlyText(deadline.value) : undefined;
  if (!deadline || !value || !overview) return undefined;

  return ctx.fact(
    value,
    "low",
    [{ url: overview.url, page: "overview", excerpt: `${deadline.label}: ${deadline.value}`, location: "deadline in the page header" }],
    { note: "Only a date was found. The time and time zone are unknown." },
  );
}

// ---------- helpers for text sections ----------

const numberFrom = (text: string) => Number(text.replace(/,/g, ""));

function overviewSection(ctx: Ctx, start: string, ends: string[]) {
  const overview = ctx.doc("overview");
  const lines = ctx.lines(overview);
  const block = sectionAfter(lines, start, ends);
  return { overview, lines, block };
}

// ---------- the extractor ----------

export const devpostExtractor = extractorFor<DevpostInput>()("devpost", {
  name(ctx) {
    const rules = ctx.doc("rules");
    const overview = ctx.doc("overview");
    const heading = ctx.lines(rules)[0];
    const m = heading ? /^(.+?)\s*\(the\s+[“"]Hackathon[”"]\)/i.exec(heading) : null;

    if (!rules || !heading || !m) {
      return ctx.unknown("The hackathon name was not found in the official rules.");
    }

    const ruleName = m[1]!.trim();
    const pageTitle = (overview?.title ?? "").replace(/\s+-\s+Devpost$/i, "").trim();

    // Prefer the page's own spelling when it starts with the rules' name.
    if (overview && pageTitle.toLowerCase().startsWith(ruleName.toLowerCase())) {
      const end = ruleName.length;
      const name = pageTitle.slice(0, end) + (pageTitle[end] === "." ? "." : "");
      return ctx.fact(name, "high", [
        ctx.textEvidence(rules, heading),
        ctx.textEvidence(overview, pageTitle.slice(0, 200)),
      ]);
    }

    return ctx.fact(ruleName, "medium", [ctx.textEvidence(rules, heading)]);
  },

  opens(ctx) {
    const d = ctx.once("dates", () => readDates(ctx));
    const [opens] = d.submission;
    return opens && d.submissionLine
      ? dateFact(ctx, opens, d.submissionLine, d.opensPage)
      : ctx.unknown(
          d.rules
            ? "No submission start was found in the official rules."
            : "The official rules page was not retrieved, so exact times are unknown.",
        );
  },

  closes(ctx) {
    const d = ctx.once("dates", () => readDates(ctx));
    const closes = d.submission[1];
    if (closes && d.submissionLine) return dateFact(ctx, closes, d.submissionLine, d.closesPage);

    return (
      closesFromOverview(ctx) ??
      ctx.unknown(
        d.rules
          ? "No submission deadline was found in the official rules."
          : "The official rules page was not retrieved, so exact times are unknown.",
      )
    );
  },

  status: (ctx) => statusFromDates(ctx),

  applyUrl(ctx) {
    const overview = ctx.doc("overview");
    const url = ctx.input.submissionUrl;
    if (!overview || !url) return ctx.unknown("No submission link was found on the overview page.");

    return ctx.fact({ url }, "medium", [ctx.textEvidence(overview, url, SUBMISSION_LINK)], {
      note: "This is Devpost's submission manager link and needs a Devpost login.",
    });
  },

  judgingPeriod(ctx) {
    const d = ctx.once("dates", () => readDates(ctx));
    const [start, end] = d.judging;
    if (!d.rules) return ctx.unknown("The official rules page was not retrieved, so exact times are unknown.");
    if (!start || !end || !d.judgingLine) return ctx.unknown("No judging period was found in the official rules.");

    return ctx.fact<DateRangeValue>({ start, end }, "high", [ctx.textEvidence(d.rules, d.judgingLine)]);
  },

  winnersAnnounced(ctx) {
    const d = ctx.once("dates", () => readDates(ctx));
    const [announced] = d.winners;
    if (!d.rules) return ctx.unknown("The official rules page was not retrieved, so exact times are unknown.");
    if (!announced || !d.winnersLine) return ctx.unknown("No winners announcement date was found in the official rules.");

    const approximate = /on or around/i.test(d.winnersLine);
    return dateFact(ctx, { ...announced, ...(approximate ? { approximate: true } : {}) }, d.winnersLine, d.winnersPage);
  },

  ageRequirement(ctx) {
    const rules = ctx.doc("rules");
    const overview = ctx.doc("overview");
    const evidence = [];

    const rulesText = ctx.lines(rules).find((l) => /at least the age of majority/i.test(l));
    if (rules && rulesText) evidence.push(ctx.textEvidence(rules, rulesText));

    const item = ctx.input.eligibility.find((e) => /age of majority/i.test(`${e.title} ${e.description ?? ""}`));
    if (overview && item) evidence.push(ctx.textEvidence(overview, item.description ?? item.title, ELIGIBILITY_PANEL));

    if (evidence.length === 0) return ctx.unknown("No age requirement was found.");

    return ctx.fact<AgeRequirementValue>({ kind: "age_of_majority", years: null }, "high", evidence, {
      note: "The minimum age depends on the entrant's country of residence. The number of years is not stated.",
    });
  },

  allowedApplicants(ctx) {
    const rules = ctx.doc("rules");
    if (!rules) return ctx.unknown("The official rules page was not retrieved.");

    const lines = ctx.lines(rules);
    const start = lines.findIndex((l) => /^the hackathon is open to:?$/i.test(l));
    if (start < 0) return ctx.unknown("No list of who may enter was found in the rules.");

    const block: string[] = [];
    for (let i = start + 1; i < lines.length; i += 1) {
      if (/^\(the above are collectively/i.test(lines[i]!)) break;
      block.push(lines[i]!);
    }

    const kinds: string[] = [];
    for (const line of block) {
      if (/^individuals\b/i.test(line)) kinds.push("individual");
      else if (/^teams\b/i.test(line)) kinds.push("team");
      else if (/^organizations\b/i.test(line)) kinds.push("organization");
    }

    return kinds.length > 0
      ? ctx.fact(kinds, "high", [ctx.textEvidence(rules, [lines[start]!, ...block])])
      : ctx.unknown("The rules list who may enter in a form Route could not read.");
  },

  excludedRegions(ctx) {
    const rules = ctx.doc("rules");
    const overview = ctx.doc("overview");
    const evidence = [];
    const fromOverview = new Set<string>();
    const fromRules = new Set<string>();
    let additionalRule: string | undefined;

    // The overview's "who can participate" list, already extracted as items.
    const items = ctx.input.eligibility;
    const label = items.findIndex((e) => /countries\/territories excluded/i.test(e.description ?? e.title));
    if (overview && label >= 0) {
      const listed = items.slice(label + 1).map((e) => e.description ?? e.title).filter(Boolean);
      for (const name of listed) fromOverview.add(normalizeRegion(name));
      if (listed.length > 0) {
        evidence.push(ctx.textEvidence(overview, ["Specific countries/territories excluded", ...listed], ELIGIBILITY_PANEL));
      }
    }

    // The official rules' clause, which says the list is not complete.
    if (rules) {
      const text = ctx.lines(rules).find((l) => /including,? but not limited to/i.test(l) && /(brazil|quebec|russia|cuba|iran)/i.test(l));
      const m = text
        ? /including,? but not limited to,?\s*(.+?)\s+and any other (?:country|countries)\s*([^)]*)\)?/i.exec(text)
        : null;

      if (text && m) {
        for (const name of splitRegionList(m[1]!)) fromRules.add(name);
        additionalRule = `any other country ${m[2]!.trim()}`.trim();
        evidence.push(ctx.textEvidence(rules, text.slice(0, 400)));
      }
    }

    const regions = [...new Set([...fromOverview, ...fromRules])].sort((a, b) => a.localeCompare(b));
    if (regions.length === 0) return ctx.unknown("No list of excluded countries or territories was found.");

    const both = fromOverview.size > 0 && fromRules.size > 0;
    const same = both && regions.length === fromOverview.size && regions.length === fromRules.size;
    const caution = "A place that is not listed is unknown, not eligible.";
    const note = !both
      ? `Only one page listed excluded places. ${caution}`
      : same
        ? `The overview and the official rules list the same places. ${caution}`
        : `The overview and the official rules list different places, so this is the combined list. ${caution}`;

    return ctx.fact<ExcludedRegionsValue>(
      { regions, complete: false, ...(additionalRule ? { additionalRule } : {}) },
      both ? "high" : "medium",
      evidence,
      { note },
    );
  },

  categories(ctx) {
    const { overview, block } = overviewSection(ctx, "Categories", ["Bonus Prizes", "Note:*", "What to Submit"]);
    if (!overview) return ctx.unknown("The overview page was not retrieved.");
    if (!block || block.length === 0) return ctx.unknown("No categories section was found.");

    const categories: CategoryValue[] = block.map((line) => {
      const i = line.indexOf(": ");
      return i > 0 ? { name: line.slice(0, i), description: line.slice(i + 2) } : { name: line };
    });

    return ctx.fact(categories, "high", [ctx.textEvidence(overview, block)]);
  },

  bonusPrizeConditions(ctx) {
    const { overview, block } = overviewSection(ctx, "Bonus Prizes", ["Note:*", "What to Submit", "Prizes"]);
    if (!overview) return ctx.unknown("The overview page was not retrieved.");
    if (!block || block.length === 0) return ctx.unknown("No bonus prize section was found.");

    const values: BonusPrizeConditionValue[] = [];
    for (const line of block) {
      const m = /^\d+\s+(.+?):\s*\$([\d,]+)\s+to\s+(\d+)\s+projects?\s+(?:that\s+)?(.+)$/i.exec(line);
      if (!m) continue;
      values.push({
        name: m[1]!,
        amount: numberFrom(m[2]!),
        winners: Number(m[3]),
        condition: m[4]!,
        modules: [...new Set(m[4]!.match(/\brovo:[A-Za-z]+\b/g) ?? [])],
      });
    }

    return values.length > 0
      ? ctx.fact(values, "high", [ctx.textEvidence(overview, block)])
      : ctx.unknown("The bonus prize section was found but could not be read.");
  },

  deliverables(ctx) {
    const { overview, block } = overviewSection(ctx, "What to Submit", ["Prizes"]);
    if (!overview) return ctx.unknown("The overview page was not retrieved.");
    if (!block || block.length === 0) return ctx.unknown("No 'What to Submit' section was found.");

    const items: DeliverableValue[] = [];
    for (const line of block) {
      const m = /^([A-Z][A-Za-z ]{1,30})\.\s+(.+)$/.exec(line);
      if (m) items.push({ name: m[1]!, description: m[2]! });
    }

    return items.length > 0
      ? ctx.fact(items, "high", [ctx.textEvidence(overview, block)])
      : ctx.unknown("The submission section was found but could not be read.");
  },

  demoVideo(ctx) {
    const { overview, block } = overviewSection(ctx, "What to Submit", ["Prizes"]);
    if (!overview) return ctx.unknown("The overview page was not retrieved.");

    const line = (block ?? []).find((l) => /^demo video\./i.test(l));
    if (!line) return ctx.unknown("No demo video requirement was found.");

    const minutes = /(?:under|less than|up to)\s+(\d+)\s+minutes?/i.exec(line);
    const value: DemoVideoValue = {
      ...(minutes ? { maxMinutes: Number(minutes[1]) } : {}),
      ...(/youtube/i.test(line) ? { platform: "YouTube" } : {}),
      ...(/public/i.test(line) ? { mustBePublic: true } : {}),
    };

    return ctx.fact(value, minutes ? "high" : "medium", [ctx.textEvidence(overview, line)]);
  },

  prizes(ctx) {
    const { overview, block } = overviewSection(ctx, "Prizes", ["Judges", "Judging Criteria"]);
    if (!overview) return ctx.unknown("The overview page was not retrieved.");
    if (!block || block.length === 0) return ctx.unknown("No prizes section was found.");

    const prizes: PrizeValue[] = [];
    let current: PrizeValue | undefined;
    let statedTotal: string | undefined;
    let statedTotalAmount: number | undefined;

    for (const line of block) {
      let m: RegExpExecArray | null;

      if ((m = /^\$([\d,]+)(\+?)\s+in prizes$/i.exec(line))) {
        statedTotal = `$${m[1]}${m[2]}`;
        statedTotalAmount = numberFrom(m[1]!);
      } else if (/^\+\s*other prizes$/i.test(line)) {
        continue;
      } else if ((m = /^\$([\d,]+)\s+in cash$/i.exec(line))) {
        if (current) current.amount = numberFrom(m[1]!);
      } else if ((m = /^(\d+)\s+winners?$/i.exec(line))) {
        if (current) current.winners = Number(m[1]);
      } else if (/^[•*-]\s*/.test(line)) {
        current?.extras.push(line.replace(/^[•*-]\s*/, ""));
      } else {
        current = { name: line, extras: [] };
        prizes.push(current);
      }
    }

    if (prizes.length === 0) return ctx.unknown("The prizes section was found but could not be read.");

    const usd = block.some((l) => /\bUSD\b/.test(l));
    for (const prize of prizes) {
      if (usd && prize.amount !== undefined) prize.currency = "USD";
    }

    const computedCashUsd = prizes.reduce((sum, p) => sum + (p.amount ?? 0) * (p.winners ?? 1), 0);
    const value: PrizesValue = {
      prizes,
      ...(statedTotal ? { statedTotal } : {}),
      ...(statedTotalAmount !== undefined ? { statedTotalAmount } : {}),
      computedCashUsd,
      ...(statedTotalAmount !== undefined ? { matchesStatedTotal: computedCashUsd === statedTotalAmount } : {}),
    };

    const notes: string[] = [];
    if (!usd) notes.push("The currency is not stated.");
    if (statedTotalAmount !== undefined && computedCashUsd !== statedTotalAmount) {
      notes.push("The listed prizes do not add up to the advertised total.");
    }

    return ctx.fact(value, usd ? "high" : "medium", [ctx.textEvidence(overview, block)], {
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    });
  },

  judgingCriteria(ctx) {
    const { overview, block } = overviewSection(ctx, "Judging Criteria", ["Questions?"]);
    if (!overview) return ctx.unknown("The overview page was not retrieved.");
    if (!block || block.length === 0) return ctx.unknown("No judging criteria section was found.");

    const criteria: CriterionValue[] = [];
    for (let i = 0; i < block.length; i += 1) {
      const m = /^(.+?)\s+-\s+(\d{1,3})%$/.exec(block[i]!);
      if (m) criteria.push({ name: m[1]!, weightPercent: Number(m[2]), question: block[i + 1] ?? "" });
    }

    if (criteria.length === 0) return ctx.unknown("The judging criteria could not be read.");

    const total = criteria.reduce((sum, c) => sum + c.weightPercent, 0);
    const sumsTo100 = total === 100;

    return ctx.fact<JudgingCriteriaValue>(
      { criteria, weightsSumTo100: sumsTo100 },
      sumsTo100 ? "high" : "medium",
      [ctx.textEvidence(overview, block)],
      sumsTo100 ? {} : { note: `The weights add up to ${total}%, not 100%.` },
    );
  },

  judgingStages(ctx) {
    const rules = ctx.doc("rules");
    if (!rules) return ctx.unknown("The official rules page was not retrieved.");

    const lines = ctx.lines(rules);
    const stages: JudgingStageValue[] = [];
    const excerpts: string[] = [];

    for (const name of ["Stage One", "Stage Two"]) {
      const i = indexOfLine(lines, name);
      const description = i >= 0 ? lines[i + 1] : undefined;
      if (description) {
        stages.push({ name, type: /pass\/fail/i.test(description) ? "pass_fail" : "scored", description });
        excerpts.push(name, description);
      }
    }

    return stages.length > 0
      ? ctx.fact(stages, "high", [ctx.textEvidence(rules, excerpts)])
      : ctx.unknown("No judging stages were found in the rules.");
  },
});

export type DevpostFacts = FactsOf<typeof devpostExtractor>;

/** The expected facts, in order. */
export const DEVPOST_FACT_KEYS = Object.keys(devpostExtractor.facts);

/** Build the source documents for a set of retrieved Devpost pages. */
export function devpostDocuments(input: Pick<FactsInput, "pages" | "overviewUrl">): SourceDocument[] {
  return input.pages.map((page) => ({
    url: page.url,
    kind: classifyPage(page.url, input.overviewUrl),
    title: page.title,
    text: page.text,
  }));
}

export function extractDevpostFacts(input: FactsInput): DevpostFacts {
  return runExtractor(devpostExtractor, {
    documents: devpostDocuments(input),
    retrievedAt: input.retrievedAt,
    input: {
      overviewUrl: input.overviewUrl,
      eligibility: input.eligibility ?? [],
      importantDates: input.importantDates ?? [],
      ...(input.submissionUrl ? { submissionUrl: input.submissionUrl } : {}),
    },
  });
}
