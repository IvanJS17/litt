"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { LayoutDashboard } from "lucide-react";
import { useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { MatterRequestComplexity, RetainerPanel, RetainerPanelObservation, RetainerReportFigures, RetainerReportSentList } from "@mike/contracts";
import { GuideTrigger } from "@/app/components/guides/GuideTrigger";
import { MatterSectionNav } from "@/app/components/profile/MatterSectionNav";
import { SELECT_CLASS, useRequestWords } from "@/app/components/requests/requestFields";
import { EmptyState } from "@/app/components/ui/empty-state";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getReportSentHistory, getRetainerPanel } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { panelQuarterOptions } from "./panelQuarters";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} min-w-0 space-y-2 p-5`}>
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
 * The partner's panel of a retainer (docs/retainer-panel.md): the firm's own
 * reading of how the retainer behaves, an input to pricing it by the value it
 * gives. Owners and editors only; it is computed on every read, never exported
 * and never part of the report the client gets. It measures the retainer, not
 * anybody's performance, and the page says so on screen.
 */
export function MatterPanel({ projectId, matterId }: { projectId: string; matterId: string }) {
  const t = useTranslations();
  const words = useRequestWords();
  const quarterId = useId();
  const [history, setHistory] = useState<RetainerReportSentList | null>(null);
  // The panel is kept with the quarter it was read for: another quarter shows the loading state.
  const [loaded, setLoaded] = useState<{ quarter: string; panel: RetainerPanel } | null>(null);
  const [quarter, setQuarter] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const options = useMemo(() => panelQuarterOptions(new Date()), []);

  // The history says whether the caller may read the panel (an owner or editor who is not in training).
  useEffect(() => {
    let current = true;
    getReportSentHistory(projectId, matterId).then(
      (next) => {
        if (current) setHistory(next);
      },
      (error) => {
        if (!current) return;
        setLoadFailed(true);
        notifyError(error, { action: tRef.current("retainerPanel.couldNotLoad") });
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, matterId, reload]);

  const canRead = history?.retainer === true && history.can_write;
  useEffect(() => {
    if (!canRead) return;
    let current = true;
    getRetainerPanel(projectId, matterId, quarter || undefined).then(
      (next) => {
        if (current) setLoaded({ quarter, panel: next });
      },
      (error) => {
        if (!current) return;
        setLoadFailed(true);
        notifyError(error, { action: tRef.current("retainerPanel.couldNotLoad") });
      },
    );
    return () => {
      current = false;
    };
  }, [canRead, projectId, matterId, quarter, reload]);

  const panel = loaded && loaded.quarter === quarter ? loaded.panel : null;
  const quarterName = (ref: { year: number; number: number }) =>
    t("retainerPanel.quarterName", { number: ref.number, year: String(ref.year) });
  const none = t("retainerPanel.noData");
  const days = (value: number | null) => (value === null ? none : value);

  const observation = (entry: RetainerPanelObservation): string => {
    const values = { direction: entry.direction, from: entry.from, to: entry.to };
    switch (entry.kind) {
      case "received":
        return t("retainerPanel.observation.received", values);
      case "median_days":
        return t("retainerPanel.observation.medianDays", values);
      case "type":
        return t("retainerPanel.observation.type", { ...values, type: words.type({ name: entry.name ?? null, seed_key: entry.seed_key ?? null }) });
      default:
        return t("retainerPanel.observation.complexity", { ...values, complexity: words.complexity(entry.complexity as MatterRequestComplexity) });
    }
  };

  const figureRow = (figures: RetainerReportFigures | null): ReactNode[] =>
    figures
      ? [figures.received, figures.closed, figures.open_at_end, days(figures.median_calendar_days), days(figures.average_calendar_days)]
      : [none, none, none, none, none];

  return (
    <main className="min-h-full px-4 py-6 md:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="space-y-2">
          <Link
            href={`/projects/${encodeURIComponent(projectId)}`}
            className="inline-block rounded text-xs text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {t("retainerReport.backToMatter")}
          </Link>
          <MatterSectionNav projectId={projectId} matterId={matterId} current="panel" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h1 className="font-serif text-2xl text-gray-900">{t("retainerPanel.title")}</h1>
              <GuideTrigger id="donna_retainer_report" />
            </div>
            <p className="mt-1 text-sm text-gray-600">{t("retainerPanel.subtitle")}</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{t("retainerPanel.legend")}</p>
          </div>
        </header>

        {loadFailed ? (
          <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`} role="alert">
            <p className="text-sm text-red-700">{t("retainerPanel.couldNotLoad")}</p>
            <PillButtonUI
              type="button"
              tone="white"
              size="sm"
              onClick={() => {
                setLoadFailed(false);
                setReload((value) => value + 1);
              }}
            >
              {t("retainerReport.retry")}
            </PillButtonUI>
          </section>
        ) : !history ? (
          <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`} aria-busy="true" aria-label={t("retainerPanel.loading")}>
            {[0, 1, 2].map((row) => (
              <div key={row} className="space-y-2" aria-hidden="true">
                <div className="h-4 w-1/3 animate-pulse rounded bg-app-surface" />
                <div className="h-16 w-full animate-pulse rounded bg-app-surface" />
              </div>
            ))}
          </section>
        ) : !history.retainer ? (
          <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} p-5 md:p-6`}>
            <EmptyState icon={<LayoutDashboard />} title={t("retainerReport.retainer.offTitle")} description={t("retainerPanel.offDescription")} />
          </section>
        ) : !history.can_write ? (
          <p className="text-sm text-gray-600">{history.in_training ? t("retainerPanel.inTraining") : t("retainerPanel.readOnly")}</p>
        ) : (
          <div className="space-y-5">
            <div className="space-y-1">
              <label htmlFor={quarterId} className="block text-xs font-medium text-gray-900">
                {t("retainerPanel.quarterLabel")}
              </label>
              <select id={quarterId} className={SELECT_CLASS} value={quarter} onChange={(event) => setQuarter(event.target.value)}>
                {options.map((option) => (
                  <option key={option.value || "last"} value={option.value}>
                    {option.kind === "current"
                      ? t("retainerPanel.currentQuarter")
                      : option.kind === "last"
                        ? t("retainerPanel.lastQuarter", { name: quarterName({ year: option.year!, number: option.number! }) })
                        : quarterName({ year: option.year!, number: option.number! })}
                  </option>
                ))}
              </select>
            </div>

            {!panel ? (
              <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-2 p-5`} aria-busy="true" aria-label={t("retainerPanel.loading")}>
                <div className="h-4 w-1/3 animate-pulse rounded bg-app-surface" />
                <div className="h-24 w-full animate-pulse rounded bg-app-surface" />
              </section>
            ) : (
              <>
                <Section id="panel-series" title={t("retainerPanel.series.title")}>
                  <p className="text-sm text-gray-700">{t("retainerPanel.series.intro")}</p>
                  <Table
                    label={t("retainerPanel.series.title")}
                    head={[
                      t("retainerPanel.col.quarter"),
                      t("retainerPanel.col.received"),
                      t("retainerPanel.col.closed"),
                      t("retainerPanel.col.openAtEnd"),
                      t("retainerPanel.col.median"),
                      t("retainerPanel.col.average"),
                    ]}
                    rows={panel.series.map((entry) => [
                      entry.quarter.in_progress ? t("retainerPanel.inProgress", { name: quarterName(entry.quarter) }) : quarterName(entry.quarter),
                      ...figureRow(entry.figures),
                    ])}
                  />
                </Section>

                <Section id="panel-observations" title={t("retainerPanel.observations.title")}>
                  {panel.observations.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5 text-sm text-gray-800">
                      {panel.observations.map((entry, index) => (
                        <li key={index}>{observation(entry)}</li>
                      ))}
                    </ul>
                  ) : panel.selected.quarter.has_data === false ? (
                    <p className="text-sm text-gray-600">{t("retainerPanel.observations.noData")}</p>
                  ) : (panel.selected.figures?.total ?? 0) < panel.min_requests || panel.selected.quarter.in_progress ? (
                    <p className="text-sm text-gray-600">{t("retainerPanel.observations.notCompared", { count: panel.min_requests })}</p>
                  ) : (
                    <p className="text-sm text-gray-600">{t("retainerPanel.observations.none")}</p>
                  )}
                </Section>

                <Section id="panel-detail" title={t("retainerPanel.detail.title", { name: quarterName(panel.selected.quarter) })}>
                  {panel.selected.figures === null || panel.selected.by_complexity === null ? (
                    <p className="text-sm text-gray-600">{t("retainerPanel.noDataQuarter")}</p>
                  ) : (
                    <div className="space-y-4">
                      <p className="text-sm text-gray-700">{t("retainerPanel.detail.total", { count: panel.selected.figures.total })}</p>
                      <Table
                        label={t("retainerPanel.detail.byType")}
                        head={[t("retainerPanel.detail.byType"), t("retainerPanel.col.requests")]}
                        rows={panel.selected.by_type.map((entry) => [words.type({ name: entry.name, seed_key: entry.seed_key }), entry.count])}
                      />
                      <Table
                        label={t("retainerPanel.detail.byComplexity")}
                        head={[t("retainerPanel.detail.byComplexity"), t("retainerPanel.col.requests")]}
                        rows={(Object.keys(panel.selected.by_complexity) as MatterRequestComplexity[]).map((key) => [
                          words.complexity(key),
                          panel.selected.by_complexity![key],
                        ])}
                      />
                      <p className="text-sm text-gray-700">{t("retainerPanel.detail.rounds", { count: panel.selected.rounds_total ?? 0 })}</p>
                      {panel.selected.rounds_by_type.length > 0 ? (
                        <Table
                          label={t("retainerPanel.detail.roundsByType")}
                          head={[t("retainerPanel.detail.roundsByType"), t("retainerPanel.col.rounds")]}
                          rows={panel.selected.rounds_by_type.map((entry) => [words.type({ name: entry.name, seed_key: entry.seed_key }), entry.rounds])}
                        />
                      ) : null}
                      {panel.selected.by_level ? (
                        <div className="space-y-1">
                          <Table
                            label={t("retainerPanel.detail.byLevel")}
                            head={[t("retainerPanel.detail.byLevel"), t("retainerPanel.col.requests")]}
                            rows={(["apprentice", "junior", "senior", "partner"] as const).map((key) => [words.level(key), panel.selected.by_level![key]])
                              .concat([[t("retainerPanel.unassigned"), panel.selected.by_level.unassigned]])}
                          />
                          <p className="text-xs text-gray-500">{t("retainerPanel.detail.levelNote")}</p>
                        </div>
                      ) : (
                        <p className="text-xs text-gray-500">{t("retainerPanel.detail.levelHidden", { count: panel.min_requests })}</p>
                      )}
                      <div className="space-y-1">
                        <h3 className="text-sm font-medium text-gray-900">{t("retainerPanel.detail.repeated")}</h3>
                        {panel.selected.repeated_routine_types.length === 0 ? (
                          <p className="text-sm text-gray-600">{t("retainerPanel.detail.repeatedNone", { count: panel.min_requests })}</p>
                        ) : (
                          <ul className="list-disc pl-5 text-sm text-gray-800">
                            {panel.selected.repeated_routine_types.map((entry) => (
                              <li key={entry.type_id}>
                                {t("retainerPanel.detail.repeatedEntry", { type: words.type({ name: entry.name, seed_key: entry.seed_key }), count: entry.count })}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  )}
                </Section>

                <Section id="panel-watch" title={t("retainerPanel.watch.title")}>
                  <p className="text-sm text-gray-700">{t("retainerPanel.watch.facts", { count: panel.watch.confirmed_facts })}</p>
                  <p className="text-sm text-gray-700">{t("retainerPanel.watch.upcoming", { count: panel.watch.upcoming_90_days })}</p>
                </Section>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

export default MatterPanel;
