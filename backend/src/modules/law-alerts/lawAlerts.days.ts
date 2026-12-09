// Calendar days of the sweep, in the firm's zone. A day is a plain ISO date
// (YYYY-MM-DD), never an instant; only "what day is it today" needs a zone.

export const LAW_ALERT_TIME_ZONE = "America/Mexico_City";
/** The sweep runs from this hour of the day (America/Mexico_City). */
export const LAW_ALERT_SWEEP_HOUR = 8;

const DAY_MS = 86_400_000;

function partsIn(now: Date): { year: string; month: string; day: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: LAW_ALERT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), hour: Number(get("hour")) };
}

/** Today's date in Mexico City. */
export function mexicoCityDay(now: Date): string {
  const { year, month, day } = partsIn(now);
  return `${year}-${month}-${day}`;
}

/** Whether the sweep's hour has come on this day in Mexico City. */
export function sweepHourReached(now: Date): boolean {
  return partsIn(now).hour >= LAW_ALERT_SWEEP_HOUR;
}

export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** `day` moved by whole calendar days. `day` must be a calendar day. */
export function addCalendarDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
