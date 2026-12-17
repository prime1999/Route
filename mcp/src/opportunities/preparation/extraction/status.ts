import type { DateValue, OpportunityState } from "../values.js";

const DAY_MS = 86_400_000;

export interface DerivedStatus {
  state: OpportunityState;
  /** Why the state is not certain, when it is not. */
  caveat?: string;
}

/**
 * Work out whether an opportunity is open from its dates and the time they
 * were read. A date with no time or zone is only trusted when the day is
 * clearly past or clearly in the future. Near the boundary the answer is
 * "unknown", never a guess.
 */
export function deriveStatus(
  opens: DateValue | undefined,
  closes: DateValue | undefined,
  now: string,
): DerivedStatus {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) return { state: "unknown", caveat: "The time of reading is not valid." };

  const day = (d: DateValue) => Date.parse(`${d.local.slice(0, 10)}T00:00:00Z`);

  if (opens) {
    if (opens.iso) {
      if (nowMs < Date.parse(opens.iso)) return { state: "upcoming" };
    } else if (nowMs < day(opens) - DAY_MS) {
      return { state: "upcoming" };
    }
  }

  if (!closes) {
    return { state: "unknown", caveat: "No closing date is known." };
  }

  if (closes.iso) {
    return nowMs > Date.parse(closes.iso) ? { state: "closed" } : { state: "open" };
  }

  // A closing date with no time or zone.
  const closeDay = day(closes);
  if (nowMs >= closeDay + 2 * DAY_MS) return { state: "closed" };
  if (nowMs < closeDay - DAY_MS) return { state: "open" };

  return {
    state: "unknown",
    caveat: "It closes within a day of now and the closing time and zone are not stated.",
  };
}
