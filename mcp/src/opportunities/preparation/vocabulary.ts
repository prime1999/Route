import { z } from "zod";

import type { MaybeFact } from "./facts.js";

/**
 * The shared fact vocabulary.
 *
 * A fact key that more than one source reports must have the same value
 * shape everywhere. An agent then reads "closes" or "compensation" the same
 * way for a job, a grant and a hackathon.
 *
 * Sources add their own keys for things only they have (a hackathon's judging
 * criteria, a grant's cost sharing). Those do not need to be listed here.
 * When a second source starts reporting one, add it here with its shape.
 *
 * Keys, and which kinds of opportunity report them:
 *
 *   name               all    The opportunity's name
 *   opens              all    When applications or submissions open
 *   closes             all    When they close
 *   status             all    open, closed, upcoming or unknown
 *   applyUrl           all    Where to apply
 *   compensation       jobs, grants   Pay or award range
 *   allowedApplicants  hackathons, grants   Who may apply
 *   excludedRegions    hackathons   Places that may not enter
 *   ageRequirement     hackathons   The age rule
 *   requirements       jobs, grants   What an applicant needs
 */

const dateValue = z.object({
  local: z.string(),
  timezone: z.string(),
  iso: z.string().optional(),
  approximate: z.boolean().optional(),
});

export const SHARED_FACT_SCHEMAS: Record<string, z.ZodType> = {
  name: z.string().min(1),
  opens: dateValue,
  closes: dateValue,
  status: z.object({
    state: z.enum(["open", "closed", "upcoming", "unknown"]),
    basis: z.enum(["listed_status", "dates"]),
  }),
  applyUrl: z.object({ url: z.string().min(1) }),
  compensation: z.object({
    kind: z.enum(["salary", "award"]),
    min: z.number().optional(),
    max: z.number().optional(),
    currency: z.string().optional(),
    period: z.enum(["year", "month", "week", "day", "hour", "one_time"]).optional(),
  }),
  allowedApplicants: z.array(z.string()),
  excludedRegions: z.object({
    regions: z.array(z.string()),
    complete: z.literal(false),
    additionalRule: z.string().optional(),
  }),
  ageRequirement: z.object({
    kind: z.enum(["age_of_majority", "minimum_age"]),
    years: z.number().nullable(),
  }),
  requirements: z.array(z.string()),
};

/** Shared keys whose value does not have the shared shape. */
export function sharedShapeProblems(facts: Record<string, MaybeFact<unknown>>): string[] {
  const problems: string[] = [];

  for (const [key, fact] of Object.entries(facts)) {
    const schema = SHARED_FACT_SCHEMAS[key];
    if (!schema || fact.status === "unknown") continue;

    const parsed = schema.safeParse(fact.value);
    if (!parsed.success) {
      problems.push(`${key} does not have the shared shape: ${parsed.error.issues[0]?.message ?? "invalid"}`);
    }
  }

  return problems;
}
