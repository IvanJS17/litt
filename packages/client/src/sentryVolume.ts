// Mirrored across backend and @mike/client; sentryMirror.test.ts enforces parity.
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : {};

const ISSUE_QUIET_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const MAX_TRACKED_ISSUES = 1_000;

/** Daily limits when nothing is configured: they protect the plan's quota from a failure loop. */
export const DEFAULT_REPEAT_EVENTS_PER_DAY = 25;
export const DEFAULT_EVENTS_PER_DAY = 500;

/** A non-negative integer from configuration; blank or invalid is the fallback. */
export function parseLimit(raw: string | undefined, fallback: number): number {
  const text = raw?.trim();
  if (!text || !/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

/** Pinned fingerprints replace stack grouping; severity retains a separate allowance. */
function issueKey(event: RecordValue): string {
  const fingerprint = event.fingerprint;
  const values = record(event.exception).values;
  const exception = Array.isArray(values) ? record(values[values.length - 1]) : {};
  const frames = record(exception.stacktrace ?? event.stacktrace).frames;
  const top = Array.isArray(frames) ? record(frames[frames.length - 1]) : {};
  return JSON.stringify([
    event.level ?? "error",
    fingerprint,
    exception.type ?? null,
    top.filename ?? null,
    top.lineno ?? null,
  ]);
}

/**
 * Sample repeated failures after privacy reconstruction. The first observation
 * of each issue/severity bypasses the repeat allowance, but every accepted
 * event consumes the hard daily ceiling. Repeats of the same issue are sent at
 * the 2nd, 4th, 8th... occurrence, within the repeat allowance. This is a local
 * budget, not a project-wide quota or an impact count.
 */
export function eventBudget(
  options: { repeatEventsPerDay?: number; eventsPerDay?: number; now?: () => number } = {},
): (event: RecordValue) => boolean {
  const limit = options.repeatEventsPerDay ?? DEFAULT_REPEAT_EVENTS_PER_DAY;
  const ceiling = options.eventsPerDay ?? DEFAULT_EVENTS_PER_DAY;
  const now = options.now ?? Date.now;
  const issues = new Map<string, { count: number; last: number }>();
  const reportedToday = new Set<string>();
  let ceilingNoticeLogged = false;
  let dayStart = now();
  let repeatsToday = 0;
  let eventsToday = 0;
  return (event) => {
    const at = now();
    if (at - dayStart >= DAY_MS) {
      dayStart = at;
      repeatsToday = 0;
      eventsToday = 0;
      reportedToday.clear();
      ceilingNoticeLogged = false;
    }
    const key = issueKey(event);
    let issue = issues.get(key);
    if (!issue || at - issue.last >= ISSUE_QUIET_MS) issue = { count: 0, last: at };
    issue.count += 1;
    issue.last = at;
    issues.delete(key);
    issues.set(key, issue);
    // LRU bound also holds when every issue is still active.
    if (issues.size > MAX_TRACKED_ISSUES) issues.delete(issues.keys().next().value!);
    event.tags = { ...record(event.tags), occurrence: issue.count };
    if (eventsToday >= ceiling) {
      if (!ceilingNoticeLogged) {
        ceilingNoticeLogged = true;
        // Fixed local text only: no event data.
        console.warn(
          "[sentry] Daily event limit reached; further reports are suppressed until the next reporting day.",
        );
      }
      return false;
    }
    const firstToday = !reportedToday.has(key) && reportedToday.size < MAX_TRACKED_ISSUES;
    if (!firstToday) {
      if (!Number.isInteger(Math.log2(issue.count)) || repeatsToday >= limit) return false;
      repeatsToday += 1;
    }
    if (firstToday) reportedToday.add(key);
    eventsToday += 1;
    return true;
  };
}
