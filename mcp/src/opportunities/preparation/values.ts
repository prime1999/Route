/**
 * Value shapes shared by every source.
 *
 * A fact key always has the same value shape no matter which source it came
 * from, so an agent reads "closes" or "compensation" the same way for a job,
 * a grant and a hackathon. vocabulary.ts enforces this in tests.
 */

export interface DateValue {
  /** Local date and time as written, e.g. 2026-12-22T12:00, or a date alone. */
  local: string;
  /** The zone name or offset as written, or "unknown". */
  timezone: string;
  /** ISO 8601 with offset, only when the zone is known. */
  iso?: string;
  /** True when the source says "on or around". */
  approximate?: boolean;
}

export interface DateRangeValue {
  start: DateValue;
  end: DateValue;
}

export type OpportunityState = "open" | "closed" | "upcoming" | "unknown";

export interface StatusValue {
  state: OpportunityState;
  /** What the state was worked out from. */
  basis: "listed_status" | "dates";
}

export interface ExcludedRegionsValue {
  regions: string[];
  /**
   * Always false. Rules usually exclude places "including but not limited
   * to" those listed, so a place that is not listed is unknown, not eligible.
   */
  complete: false;
  additionalRule?: string;
}

export interface AgeRequirementValue {
  kind: "age_of_majority" | "minimum_age";
  /** The number of years, or null when it is not stated. */
  years: number | null;
}

export interface CompensationValue {
  kind: "salary" | "award";
  min?: number;
  max?: number;
  currency?: string;
  period?: "year" | "month" | "week" | "day" | "hour" | "one_time";
}

export interface ApplyUrlValue {
  url: string;
}
