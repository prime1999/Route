/**
 * Convert a local date and time in a named time zone to an ISO 8601 string
 * with its UTC offset, so deadlines can be compared and converted reliably.
 */

const ZONE_ALIASES: Record<string, string> = {
  pacific: "America/Los_Angeles",
  pst: "America/Los_Angeles",
  pdt: "America/Los_Angeles",
  pt: "America/Los_Angeles",
  mountain: "America/Denver",
  mst: "America/Denver",
  mdt: "America/Denver",
  mt: "America/Denver",
  central: "America/Chicago",
  cst: "America/Chicago",
  cdt: "America/Chicago",
  ct: "America/Chicago",
  eastern: "America/New_York",
  est: "America/New_York",
  edt: "America/New_York",
  et: "America/New_York",
  utc: "UTC",
  gmt: "UTC",
};

const MONTHS = [
  "jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec",
];

/** January is 1. Accepts full or abbreviated English month names. */
export function monthNumber(name: string): number | undefined {
  const index = MONTHS.indexOf(name.toLowerCase().slice(0, 3));
  return index < 0 ? undefined : index + 1;
}

/** Map a label such as "Pacific Time", "PST" or "PDT" to an IANA zone. */
export function ianaZoneFor(label: string): string | undefined {
  const key = label
    .toLowerCase()
    .replace(/\b(standard|daylight)\b/g, "")
    .replace(/\btime\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return ZONE_ALIASES[key];
}

/** The zone's UTC offset in minutes at a moment in time. */
export function offsetMinutes(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longOffset",
  }).formatToParts(at);

  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name);

  if (!match || !match[1]) return 0;

  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "-" ? -minutes : minutes;
}

export interface LocalDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** The instant (milliseconds since 1970 UTC) of a local time in a zone. */
export function toEpochMs(local: LocalDateTime, zone: string): number {
  const naive = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);

  let offset = offsetMinutes(zone, new Date(naive));
  let instant = naive - offset * 60_000;

  // Near a daylight-saving change the first guess can be an hour off.
  const corrected = offsetMinutes(zone, new Date(instant));
  if (corrected !== offset) {
    offset = corrected;
    instant = naive - offset * 60_000;
  }

  return instant;
}

/** For example 2026-12-22T12:00:00-08:00. */
export function toIsoWithOffset(local: LocalDateTime, zone: string): string {
  const offset = offsetMinutes(zone, new Date(toEpochMs(local, zone)));
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const pad = (n: number) => String(n).padStart(2, "0");

  return (
    `${local.year}-${pad(local.month)}-${pad(local.day)}` +
    `T${pad(local.hour)}:${pad(local.minute)}:00` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}
