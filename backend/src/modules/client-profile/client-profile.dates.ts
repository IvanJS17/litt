/**
 * Dates and notice periods read from the words of a document, by code. A model
 * never computes a date: it copies what the document says (`value_raw`) and
 * this file turns the formats a Mexican contract uses into an ISO date, or says
 * it cannot. A date that cannot be read with certainty is left as the
 * document words it, and the radar flags the fact for review.
 */

export { normalizeDate } from "../../lib/documentDates";

/** `90 días`, `noventa (90) días hábiles`, `30 días naturales`: the number written in digits. */
export function parseNoticePeriod(raw: string): { days: number; type: "calendar" | "business" } | null {
  const match = /(\d{1,4})\s*\)?\s*d[ií]as?(?:\s+(h[aá]biles|naturales|calendario))?/i.exec(raw);
  if (!match) return null;
  return {
    days: Number(match[1]),
    type: match[2] && match[2].toLowerCase().startsWith("h") ? "business" : "calendar",
  };
}
