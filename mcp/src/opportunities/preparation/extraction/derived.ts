import type { Confidence, FactEvidence, MaybeFact } from "../facts.js";
import type { DateValue, StatusValue } from "../values.js";
import type { ExtractionContext } from "./runner.js";
import { deriveStatus } from "./status.js";

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/**
 * Facts worked out from other facts, shared by every source.
 */

/**
 * The "status" fact, worked out from the "opens" and "closes" facts and the
 * time the source was read. Declare it after those two facts. It is unknown
 * when the closing date is unknown or too close to call.
 */
export function statusFromDates(ctx: ExtractionContext<any>): MaybeFact<StatusValue> {
  const opens = ctx.get<DateValue>("opens");
  const closes = ctx.get<DateValue>("closes");

  if (!closes || closes.status === "unknown") {
    return ctx.unknown("The closing date is unknown, so Route cannot tell whether this is still open.");
  }

  const opensValue = opens && opens.status !== "unknown" ? opens.value : undefined;
  const { state, caveat } = deriveStatus(opensValue, closes.value, ctx.checkedAt);

  if (state === "unknown") {
    return ctx.unknown(caveat ?? "The status could not be worked out from the dates.");
  }

  const evidence: FactEvidence[] = [
    ...closes.evidence,
    ...(opens && opens.status !== "unknown" ? opens.evidence : []),
  ];

  const confidence: Confidence = closes.status === "conflicting" ? "medium" : closes.confidence;
  const lowest = opens && opens.status !== "unknown" && RANK[opens.confidence] < RANK[confidence]
    ? opens.confidence
    : confidence;

  return ctx.fact({ state, basis: "dates" as const }, lowest, evidence, {
    note: `Worked out from the dates and the time they were read (${ctx.checkedAt}). Check again close to the deadline.`,
  });
}
