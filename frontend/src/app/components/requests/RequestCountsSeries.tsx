"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI, TextButtonUI } from "@mike/ui";
import type { MatterRequestCounts } from "@mike/contracts";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import { getRequestCounts } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

export const SERIES_QUARTER_COUNT = 4;

/** The first day of each of the four last full calendar quarters, oldest first, from the browser's date. */
export function lastFullQuarterStarts(today: Date): string[] {
  let year = today.getFullYear();
  let quarter = Math.floor(today.getMonth() / 3) + 1;
  const starts: string[] = [];
  for (let n = 0; n < SERIES_QUARTER_COUNT; n++) {
    quarter -= 1;
    if (quarter === 0) {
      quarter = 4;
      year -= 1;
    }
    starts.unshift(`${year}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}-01`);
  }
  return starts;
}

type Quarter = { start: string; year: number; number: number; totals: Map<number, number> };

/**
 * The four last full quarters of the firm's retainers, for owners and admins,
 * drawn from the firm's existing counts: the number of requests received by
 * each "Retainer N" and nothing else (no title, level, person, rounds or days).
 * An administrator who is not on a matter never opens it. Each quarter is one
 * read of the counts and each read is recorded in the audit log before the
 * numbers arrive, so nothing is read until the person asks.
 */
export function RequestCountsSeries({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const headingId = useId();
  const [quarters, setQuarters] = useState<Quarter[] | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  async function load() {
    setState("loading");
    try {
      const starts = lastFullQuarterStarts(new Date());
      const reads: MatterRequestCounts[] = [];
      for (const start of starts) reads.push(await getRequestCounts(orgId, "quarter", start));
      setQuarters(
        reads.map((counts, index) => ({
          start: starts[index],
          year: Number(counts.period_start.slice(0, 4)),
          number: Math.floor((Number(counts.period_start.slice(5, 7)) - 1) / 3) + 1,
          totals: new Map(counts.by_matter.map((row) => [row.ordinal, row.total])),
        })),
      );
      setState("idle");
    } catch (error) {
      setQuarters(null);
      setState("failed");
      notifyError(error, { action: t("requests.countsSeries.couldNotLoad") });
    }
  }

  const ordinals = quarters ? [...new Set(quarters.flatMap((quarter) => [...quarter.totals.keys()]))].sort((a, b) => a - b) : [];
  const peak = quarters ? Math.max(1, ...quarters.flatMap((quarter) => [...quarter.totals.values()])) : 1;

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <SettingsHeading id={headingId}>{t("requests.countsSeries.title")}</SettingsHeading>
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <div className="min-w-0 space-y-1">
            <SettingsDescription>{t("requests.countsSeries.help")}</SettingsDescription>
            <SettingsDescription>{t("requests.countsSeries.audited")}</SettingsDescription>
          </div>
        </SettingsRow>
        {state === "failed" ? (
          <SettingsRow layout="stacked">
            <p role="alert" className="text-sm text-red-700">
              {t("requests.countsSeries.couldNotLoad")}
            </p>
            <TextButtonUI type="button" size="sm" onClick={() => void load()}>
              {t("requests.counts.retry")}
            </TextButtonUI>
          </SettingsRow>
        ) : state === "loading" ? (
          <SettingsRow layout="stacked">
            <div role="status" aria-label={t("requests.countsSeries.loading")} className="h-24 animate-pulse rounded-xl bg-app-surface" />
          </SettingsRow>
        ) : quarters === null ? (
          <SettingsRow layout="stacked">
            <PillButtonUI type="button" tone="white" size="normal" className="pointer-coarse:min-h-11" onClick={() => void load()}>
              {t("requests.countsSeries.show")}
            </PillButtonUI>
          </SettingsRow>
        ) : ordinals.length === 0 ? (
          <SettingsRow layout="stacked">
            <p className="text-sm text-gray-700">{t("requests.counts.emptyNoRetainers")}</p>
          </SettingsRow>
        ) : (
          <SettingsRow layout="stacked">
            <div className="min-w-0 overflow-x-auto">
              <table aria-label={t("requests.countsSeries.table")} className="w-full min-w-[28rem] text-left text-sm">
                <thead>
                  <tr className="text-xs text-gray-600">
                    <th scope="col" className="py-1 pr-3 font-medium">
                      {t("requests.countsSeries.retainer")}
                    </th>
                    {quarters.map((quarter) => (
                      <th key={quarter.start} scope="col" className="px-2 py-1 text-right font-medium">
                        {t("retainerPanel.quarterName", { number: quarter.number, year: String(quarter.year) })}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ordinals.map((ordinal) => (
                    <tr key={ordinal} className="border-t border-gray-100">
                      <th scope="row" className="py-1 pr-3 font-normal text-gray-900">
                        {t("requests.counts.matterLabel", { number: ordinal })}
                      </th>
                      {quarters.map((quarter) => {
                        const total = quarter.totals.get(ordinal);
                        return (
                          <td key={quarter.start} className="px-2 py-1 text-right tabular-nums">
                            {total === undefined ? (
                              "—"
                            ) : (
                              <span className="inline-flex items-center justify-end gap-2">
                                <span aria-hidden="true" className="inline-block h-2 rounded bg-gray-300" style={{ width: `${Math.round((total / peak) * 48)}px` }} />
                                {total}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SettingsRow>
        )}
      </GlassCardUI>
    </section>
  );
}
