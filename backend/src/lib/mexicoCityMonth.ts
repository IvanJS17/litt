// The month a monthly limit counts in: the calendar month in Mexico City.
// One implementation for every monthly limit (Donna's, a member's use of the firm's key).

/** The month a run counts in: the calendar month in Mexico City (UTC-6 all year since 2022). */
export function monthWindow(now: Date): { label: string; start: string; end: string } {
  const local = new Date(now.getTime() - 6 * 3_600_000);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const pad = (n: number) => String(n).padStart(2, "0");
  const next = month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 };
  return {
    label: `${year}-${pad(month + 1)}`,
    start: `${year}-${pad(month + 1)}-01T06:00:00.000Z`,
    end: `${next.year}-${pad(next.month + 1)}-01T06:00:00.000Z`,
  };
}
