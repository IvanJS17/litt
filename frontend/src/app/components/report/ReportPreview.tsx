"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { MatterRequestStatus, RetainerReport } from "@mike/contracts";
import { useRadarWords } from "@/app/components/radar/radarText";
import { useRequestWords } from "@/app/components/requests/requestFields";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2">
      <h2 id={id} className="font-serif text-lg text-gray-900">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Table({ label, head, rows }: { label: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full min-w-max text-left text-sm text-gray-800">
        <thead>
          <tr className="text-xs text-gray-500">
            {head.map((cell) => (
              <th key={cell} scope="col" className="py-1 pr-4 font-normal">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="align-top">
              {row.map((cell, column) => (
                <td key={column} className="py-1 pr-4 break-words">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * What the Word file will say, on the screen: the same numbers, computed from
 * confirmed data only. Results and calendar days are shown, never the effort behind them;
 * nothing here measures or estimates time worked.
 */
export function ReportPreview({ report }: { report: RetainerReport }) {
  const t = useTranslations();
  const { day, distance } = useRadarWords();
  const words = useRequestWords();
  const { requests, profile, radar, comparison, figures } = report;
  const quarter = report.period.kind === "quarter" ? report.period.quarter : null;
  const previous = comparison?.compared ? comparison.previous : null;
  const noData = report.period.has_data === false;
  const none = t("retainerReport.quarter.noDataValue");
  const stateWord = (key: MatterRequestStatus | "open_at_end") => (key === "open_at_end" ? t("retainerReport.quarter.openAtEndRow") : words.status(key));
  const counts = (label: string, entries: [string, number][]) => (
    <Table label={label} head={[label, t("retainerReport.requests.count")]} rows={entries.map(([name, count]) => [name, count])} />
  );
  return (
    <div className="min-w-0 space-y-5">
      <div className="space-y-1">
        <p className="text-sm text-gray-700">
          {quarter
            ? t("retainerReport.quarter.range", {
                name: t("retainerReport.quarter.name", { number: quarter.number, year: String(quarter.year) }),
                start: day(report.period.start),
                end: day(report.period.end),
                inProgress: String(quarter.in_progress),
              })
            : t("retainerReport.range", { start: day(report.period.start), end: day(report.period.end), days: report.period.days })}
        </p>
        <p className="text-sm font-medium text-gray-900">{t("retainerReport.disclaimer")}</p>
        <p className="text-sm text-gray-700">{t("retainerReport.scopeNote")}</p>
      </div>

      <Section id="report-requests" title={t("retainerReport.requests.title")}>
        {noData ? (
          <p className="text-sm text-gray-600">{t("retainerReport.quarter.noData")}</p>
        ) : requests.total === 0 ? (
          <p className="text-sm text-gray-600">{t("retainerReport.requests.none")}</p>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-gray-700">{t("retainerReport.requests.total", { count: requests.total })}</p>
            {previous && comparison ? (
              <Table
                label={t("retainerReport.requests.byType")}
                head={[t("retainerReport.requests.byType"), t("retainerReport.quarter.thisQuarter"), t("retainerReport.quarter.previousQuarter")]}
                rows={comparison.by_type.map((entry) => [words.type({ name: entry.name, seed_key: entry.seed_key }), entry.current, entry.previous])}
              />
            ) : (
              counts(
                t("retainerReport.requests.byType"),
                requests.by_type.map((entry) => [words.type({ name: entry.name, seed_key: entry.seed_key }), entry.count]),
              )
            )}
            {counts(
              t("retainerReport.requests.byStatus"),
              (Object.keys(requests.by_status) as (MatterRequestStatus | "open_at_end")[]).map((key) => [stateWord(key), requests.by_status[key] ?? 0]),
            )}
          </div>
        )}
      </Section>

      {noData ? null : (
      <>
      <Section id="report-closed" title={t("retainerReport.closed.title")}>
        {requests.closed.length === 0 ? (
          <p className="text-sm text-gray-600">{t("retainerReport.closed.none")}</p>
        ) : (
          <>
            <p className="text-sm text-gray-700">
              {t("retainerReport.closed.summary", {
                count: requests.closed.length,
              })}
              {requests.closed_average_calendar_days === null
                ? ""
                : ` ${t("retainerReport.closed.average", { days: requests.closed_average_calendar_days })}`}
            </p>
            <Table
              label={t("retainerReport.closed.title")}
              head={[
                t("retainerReport.col.request"),
                t("retainerReport.col.type"),
                t("retainerReport.col.received"),
                t("retainerReport.col.closed"),
                t("retainerReport.col.days"),
              ]}
              rows={requests.closed.map((request) => [
                request.title,
                words.type({ name: request.type_name, seed_key: request.seed_key }),
                day(request.received_on),
                request.closed_on ? day(request.closed_on) : "",
                request.calendar_days,
              ])}
            />
          </>
        )}
      </Section>

      <Section id="report-open" title={quarter ? t("retainerReport.quarter.openAtEnd") : t("retainerReport.open.title")}>
        {requests.open.length === 0 ? (
          <p className="text-sm text-gray-600">{t("retainerReport.open.none")}</p>
        ) : (
          <Table
            label={quarter ? t("retainerReport.quarter.openAtEnd") : t("retainerReport.open.title")}
            head={[
              t("retainerReport.col.request"),
              t("retainerReport.col.type"),
              t("retainerReport.col.status"),
              t("retainerReport.col.received"),
              t("retainerReport.col.daysOpen"),
            ]}
            rows={requests.open.map((request) => [
              request.title,
              words.type({ name: request.type_name, seed_key: request.seed_key }),
              stateWord(request.status),
              day(request.received_on),
              request.calendar_days,
            ])}
          />
        )}
      </Section>

      {quarter ? (
        <Section id="report-responded" title={t("retainerReport.quarter.responded.title")}>
          <p className="text-sm text-gray-700">{t("retainerReport.quarter.responded.intro")}</p>
          <Table
            label={t("retainerReport.quarter.responded.title")}
            head={[
              t("retainerReport.quarter.metric"),
              t("retainerReport.quarter.thisQuarter"),
              ...(previous ? [t("retainerReport.quarter.previousQuarter")] : []),
            ]}
            rows={(
              [
                ["received", figures.received, previous?.received],
                ["closed", figures.closed, previous?.closed],
                ["openAtEndRow", figures.open_at_end, previous?.open_at_end],
                ["median", figures.median_calendar_days ?? none, previous ? (previous.median_calendar_days ?? none) : undefined],
                ["average", figures.average_calendar_days ?? none, previous ? (previous.average_calendar_days ?? none) : undefined],
              ] as const
            ).map(([key, now, before]) => [t(`retainerReport.quarter.${key}`), now, ...(previous ? [before ?? ""] : [])])}
          />
          {previous ? null : (
            <p className="text-sm text-gray-600">
              {comparison && !comparison.previous_has_data ? t("retainerReport.quarter.previousNoData") : t("retainerReport.quarter.notCompared")}
            </p>
          )}
        </Section>
      ) : null}
      </>
      )}

      <Section id="report-profile" title={t("retainerReport.profile.title")}>
        <p className="text-sm text-gray-700">{t("retainerReport.profile.total", { count: profile.confirmed_total })}</p>
        <h3 className="text-sm font-medium text-gray-900">{t("retainerReport.profile.changed")}</h3>
        {profile.confirmed_in_period.length === 0 ? (
          <p className="text-sm text-gray-600">{t("retainerReport.profile.none")}</p>
        ) : (
          <Table
            label={t("retainerReport.profile.changed")}
            head={[t("retainerReport.col.fact"), t("retainerReport.col.kind"), t("retainerReport.col.confirmed")]}
            rows={profile.confirmed_in_period.map((fact) => [fact.label, t(`clientProfile.kind.${fact.kind}`), day(fact.confirmed_on)])}
          />
        )}
      </Section>

      <Section id="report-radar" title={t("retainerReport.radar.title")}>
        <p className="text-sm text-gray-700">
          {t("retainerReport.radar.intro", { start: day(report.horizon.start), end: day(report.horizon.end) })}
        </p>
        {radar.upcoming.length === 0 ? (
          <p className="text-sm text-gray-600">{t("retainerReport.radar.none")}</p>
        ) : (
          <Table
            label={t("retainerReport.radar.title")}
            head={[t("retainerReport.col.date"), t("retainerReport.col.deadline"), t("retainerReport.col.in")]}
            rows={radar.upcoming.map((item) => [
              day(item.due_on),
              `${item.label} (${t(`radar.type.${item.type}`)})`,
              distance(item) ?? "",
            ])}
          />
        )}
      </Section>
    </div>
  );
}
