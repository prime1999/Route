import type { DateValue } from "../values.js";
import {
  ianaZoneFor,
  monthNumber,
  toIsoWithOffset,
  type LocalDateTime,
} from "../timezones.js";

/**
 * Date parsing shared by every source. Every function returns a DateValue
 * that says what is known: a date alone, a time with no zone, or a full
 * instant with an offset. Nothing is guessed.
 */

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function hour24(hour: number, meridiem: string): number {
  return (hour % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0);
}

const LONG_DATETIME =
  /(?:[A-Z][a-z]+day,\s+)?([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})\s+\((\d{1,2}):(\d{2})\s*([AaPp][Mm])\s+([^)]+?)\)/g;

/**
 * Dates written like "Tuesday, December 22, 2026 (12:00 pm Pacific Time)".
 * A line may hold several, for example the start and end of a period.
 */
export function parseLongDateTimes(text: string): DateValue[] {
  const values: DateValue[] = [];

  for (const m of text.matchAll(LONG_DATETIME)) {
    const month = monthNumber(m[1]!);
    if (!month) continue;

    const local: LocalDateTime = {
      year: Number(m[3]),
      month,
      day: Number(m[2]),
      hour: hour24(Number(m[4]), m[6]!),
      minute: Number(m[5]),
    };
    const timezone = m[7]!.trim();
    const zone = ianaZoneFor(timezone);

    values.push({
      local: `${local.year}-${pad(local.month)}-${pad(local.day)}T${pad(local.hour)}:${pad(local.minute)}`,
      timezone,
      ...(zone ? { iso: toIsoWithOffset(local, zone) } : {}),
    });
  }

  return values;
}

/** A date with no time, written like "Dec 22, 2026" or "December 22, 2026". */
export function parseDateOnlyText(text: string): DateValue | undefined {
  const m = /([A-Za-z]+)\.?\s+(\d{1,2}),\s+(\d{4})/.exec(text);
  const month = m ? monthNumber(m[1]!) : undefined;
  if (!m || !month) return undefined;

  return { local: `${m[3]}-${pad(month)}-${pad(Number(m[2]))}`, timezone: "unknown" };
}

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * ISO 8601 text: a date alone, a date and time with no zone, or an instant
 * with a zone ("Z" or an offset).
 */
export function parseIsoDate(value: string): DateValue | undefined {
  const m = ISO.exec(value.trim());
  if (!m) return undefined;

  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (m[4] === undefined) return { local: date, timezone: "unknown" };

  const local = `${date}T${m[4]}:${m[5]}`;
  const zone = m[6];

  if (!zone) return { local, timezone: "unknown" };

  const offset =
    zone === "Z" ? "+00:00" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;

  return {
    local,
    timezone: zone === "Z" ? "UTC" : offset,
    iso: `${local}:00${offset}`,
  };
}

/** True when two dates with offsets are the same instant. */
export function sameInstant(a: DateValue, b: DateValue): boolean | undefined {
  if (!a.iso || !b.iso) return undefined;
  return Date.parse(a.iso) === Date.parse(b.iso);
}
