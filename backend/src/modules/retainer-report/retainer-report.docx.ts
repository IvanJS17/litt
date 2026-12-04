/**
 * The report as a Word file: the same numbers as the screen, written as
 * Markdown and turned into DOCX by the repository's own converter
 * (lib/markdownDocx). Text a person typed (a request's title, a fact's label,
 * a type's name) is escaped, so it can never become Markdown structure.
 */

import type { RetainerReport } from "@mike/contracts";
import { markdownToDocx } from "../../lib/markdownDocx";
import { labelsFor, type ReportLabels } from "./retainer-report.labels";

/** Text typed by a person, safe inside a Markdown paragraph or table cell. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_{}\[\]<>()#+\-!|~]/g, (char) => `\\${char}`);
}

const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  return [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");
}

/** The state word of a row or count; `open_at_end` only exists in a past period. */
const statusWord = (report: RetainerReport, key: keyof RetainerReport["requests"]["by_status"]) => {
  const labels = labelsFor(report.locale);
  return key === "open_at_end" ? labels.quarter.openAtEnd : labels.status[key];
};

function requestRows(report: RetainerReport, labels: ReportLabels, kind: "closed" | "open") {
  const items = report.requests[kind];
  const head =
    kind === "closed"
      ? [labels.colRequest, labels.type, labels.colReceived, labels.colClosed, labels.colDays]
      : [labels.colRequest, labels.type, labels.colStatus, labels.colReceived, labels.colDaysOpen];
  const rows = items.map((request) => {
    const common = [
      escapeMarkdown(request.title),
      escapeMarkdown(labels.typeName(request.seed_key, request.type_name)),
    ];
    return kind === "closed"
      ? [...common, request.received_on, request.closed_on ?? "", String(request.calendar_days)]
      : [...common, statusWord(report, request.status), request.received_on, String(request.calendar_days)];
  });
  return table(head, rows);
}

export type ReportDocOptions = {
  /** The partner's own sentence, typed before downloading. Never stored. */
  sentence?: string | null;
};

const figureText = (value: number | null, labels: ReportLabels) => (value === null ? labels.quarter.noData : String(value));

/** The quarterly report: what was handled, how it was answered, what is watched, what comes. */
function quarterMarkdown(report: RetainerReport, options: ReportDocOptions): string {
  const labels = labelsFor(report.locale);
  const q = labels.quarter;
  const { requests, comparison, figures } = report;
  const ref = report.period.quarter;
  const compared = comparison?.compared === true && comparison.previous !== null;
  const previous = comparison?.previous ?? null;
  const out: string[] = [];
  out.push(`# ${q.title}`);
  if (report.matter_name) out.push(`**${labels.matter}:** ${escapeMarkdown(report.matter_name)}`);
  out.push(
    q.period(
      ref ? q.name(ref.year, ref.number) : "",
      labels.date(report.period.start),
      labels.date(report.period.end),
      ref?.in_progress === true,
    ),
  );
  out.push(`**${escapeMarkdown(labels.disclaimer)}**`);
  out.push(escapeMarkdown(labels.scopeNote));

  out.push(`## ${q.attendedHeading}`);
  if (!report.period.has_data) {
    out.push(q.noDataPeriod);
  } else if (requests.total === 0) {
    out.push(labels.noRequests);
  } else {
    out.push(labels.requestsTotal(requests.total));
    out.push(`### ${labels.byType}`);
    out.push(
      compared && comparison
        ? table(
            [labels.type, q.thisQuarter, q.previousQuarter],
            comparison.by_type.map((entry) => [
              escapeMarkdown(labels.typeName(entry.seed_key, entry.name)),
              String(entry.current),
              String(entry.previous),
            ]),
          )
        : table(
            [labels.type, labels.count],
            requests.by_type.map((entry) => [escapeMarkdown(labels.typeName(entry.seed_key, entry.name)), String(entry.count)]),
          ),
    );
    out.push(`### ${labels.byStatus}`);
    out.push(
      table(
        [labels.colStatus, labels.count],
        (Object.keys(requests.by_status) as (keyof typeof requests.by_status)[]).map((key) => [
          statusWord(report, key),
          String(requests.by_status[key] ?? 0),
        ]),
      ),
    );
  }
  if (report.period.has_data) {
    out.push(`### ${labels.closedHeading}`);
    out.push(requests.closed.length === 0 ? labels.noneClosed : requestRows(report, labels, "closed"));
    out.push(`### ${q.openAtEndHeading}`);
    out.push(requests.open.length === 0 ? labels.noneOpen : requestRows(report, labels, "open"));

    out.push(`## ${q.respondedHeading}`);
    out.push(q.respondedIntro);
    const metrics: [string, string, string | null][] = [
      [q.received, String(figures.received), previous ? String(previous.received) : null],
      [q.closed, String(figures.closed), previous ? String(previous.closed) : null],
      [q.openAtEnd, String(figures.open_at_end), previous ? String(previous.open_at_end) : null],
      [q.median, figureText(figures.median_calendar_days, labels), previous ? figureText(previous.median_calendar_days, labels) : null],
      [q.average, figureText(figures.average_calendar_days, labels), previous ? figureText(previous.average_calendar_days, labels) : null],
    ];
    out.push(
      compared
        ? table([q.metric, q.thisQuarter, q.previousQuarter], metrics.map(([name, now, before]) => [name, now, before ?? ""]))
        : table([q.metric, q.thisQuarter], metrics.map(([name, now]) => [name, now])),
    );
    if (!compared) out.push(comparison && !comparison.previous_has_data ? q.previousNoData : q.notCompared);
  }

  out.push(`## ${q.watchedHeading}`);
  out.push(labels.profileTotal(report.profile.confirmed_total));
  out.push(`### ${labels.profileChanged}`);
  out.push(
    report.profile.confirmed_in_period.length === 0
      ? labels.noProfileChanges
      : table(
          [labels.colFact, labels.colKind, labels.colConfirmed],
          report.profile.confirmed_in_period.map((fact) => [escapeMarkdown(fact.label), labels.kind[fact.kind], fact.confirmed_on]),
        ),
  );

  out.push(`## ${q.aheadHeading}`);
  out.push(labels.radarIntro(labels.date(report.horizon.start), labels.date(report.horizon.end)));
  out.push(upcomingTable(report, labels));
  if (options.sentence) {
    out.push(`### ${q.partnerNote}`);
    out.push(escapeMarkdown(options.sentence));
  }
  out.push(`*${escapeMarkdown(labels.disclaimer)}*`);
  out.push(`*${escapeMarkdown(labels.scopeNote)}*`);
  return out.join("\n\n") + "\n";
}

function upcomingTable(report: RetainerReport, labels: ReportLabels): string {
  return report.radar.upcoming.length === 0
    ? labels.noRadar
    : table(
        [labels.colDate, labels.colItem, labels.colWhen],
        report.radar.upcoming.map((item) => [
          item.due_on,
          `${escapeMarkdown(item.label)} (${labels.radarType[item.type]})`,
          item.days_left === 0 ? labels.today : labels.inDays(item.days_left),
        ]),
      );
}

/** The report in Markdown, in the report's language. */
export function reportMarkdown(report: RetainerReport, options: ReportDocOptions = {}): string {
  if (report.period.kind === "quarter") return quarterMarkdown(report, options);
  const labels = labelsFor(report.locale);
  const out: string[] = [];
  out.push(`# ${labels.title}`);
  if (report.matter_name) out.push(`**${labels.matter}:** ${escapeMarkdown(report.matter_name)}`);
  out.push(labels.period(labels.date(report.period.start), labels.date(report.period.end), report.period.days));
  out.push(`**${escapeMarkdown(labels.disclaimer)}**`);
  out.push(escapeMarkdown(labels.scopeNote));

  const { requests } = report;
  out.push(`## ${labels.requestsHeading}`);
  if (requests.total === 0) {
    out.push(labels.noRequests);
  } else {
    out.push(labels.requestsTotal(requests.total));
    out.push(`### ${labels.byType}`);
    out.push(
      table(
        [labels.type, labels.count],
        requests.by_type.map((entry) => [escapeMarkdown(labels.typeName(entry.seed_key, entry.name)), String(entry.count)]),
      ),
    );
    out.push(`### ${labels.byStatus}`);
    out.push(
      table(
        [labels.colStatus, labels.count],
        (Object.keys(requests.by_status) as (keyof typeof requests.by_status)[]).map((key) => [
          statusWord(report, key),
          String(requests.by_status[key] ?? 0),
        ]),
      ),
    );
  }

  out.push(`## ${labels.closedHeading}`);
  if (requests.closed.length === 0) {
    out.push(labels.noneClosed);
  } else {
    const average = requests.closed_average_calendar_days;
    out.push(labels.closedSummary(requests.closed.length, average === null ? null : String(average)));
    out.push(requestRows(report, labels, "closed"));
  }

  out.push(`## ${labels.openHeading}`);
  out.push(requests.open.length === 0 ? labels.noneOpen : requestRows(report, labels, "open"));

  out.push(`## ${labels.profileHeading}`);
  out.push(labels.profileTotal(report.profile.confirmed_total));
  out.push(`### ${labels.profileChanged}`);
  out.push(
    report.profile.confirmed_in_period.length === 0
      ? labels.noProfileChanges
      : table(
          [labels.colFact, labels.colKind, labels.colConfirmed],
          report.profile.confirmed_in_period.map((fact) => [
            escapeMarkdown(fact.label),
            labels.kind[fact.kind],
            fact.confirmed_on,
          ]),
        ),
  );

  out.push(`## ${labels.radarHeading}`);
  out.push(labels.radarIntro(labels.date(report.horizon.start), labels.date(report.horizon.end)));
  out.push(upcomingTable(report, labels));
  if (options.sentence) {
    out.push(`## ${labels.quarter.partnerNote}`);
    out.push(escapeMarkdown(options.sentence));
  }
  out.push(`*${escapeMarkdown(labels.disclaimer)}*`);
  out.push(`*${escapeMarkdown(labels.scopeNote)}*`);
  return out.join("\n\n") + "\n";
}

export function reportDocx(report: RetainerReport, options: ReportDocOptions = {}): Promise<Buffer> {
  return markdownToDocx(reportMarkdown(report, options));
}

/** `reporte-iguala-2026-11-17.docx` / `retainer-report-2026-11-17.docx`; a quarter: `reporte-trimestral-2026-T3.docx`. */
export function reportFilename(report: RetainerReport): string {
  const ref = report.period.quarter;
  if (report.period.kind === "quarter" && ref)
    return `${report.locale === "es-MX" ? "reporte-trimestral" : "quarterly-report"}-${ref.year}-${report.locale === "es-MX" ? "T" : "Q"}${ref.number}.docx`;
  const stem = report.locale === "es-MX" ? "reporte-iguala" : "retainer-report";
  return `${stem}-${report.period.end}.docx`;
}
