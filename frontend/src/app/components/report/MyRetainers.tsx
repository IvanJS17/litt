"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { MyRetainers } from "@mike/contracts";
import { errorCode } from "@/app/lib/userFacingError";
import { getMyRetainers } from "@/app/lib/mikeApi";
import { usePanelObservation } from "./panelObservation";

/**
 * "Mis igualas" on the home of a firm's workspace: the retainers where I am the
 * matter owner or an editor, with the last full quarter's figures and what
 * changed, so I know whom to call this week without opening each one. The
 * figures are the retainer's, never anybody's performance. It shows nothing
 * for a person with no retainers and nothing for a person in training (the
 * panel is the responsible lawyer's); a failed load says so in place.
 */
export function MyRetainersList({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const observation = usePanelObservation();
  const [reload, setReload] = useState(0);
  const key = `${orgId}:${reload}`;
  const [loaded, setLoaded] = useState<{ key: string; data: MyRetainers | null; hidden: boolean } | null>(null);
  const settled = loaded?.key === key ? loaded : null;
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  useEffect(() => {
    let current = true;
    getMyRetainers(orgId).then(
      (next) => {
        if (current) setLoaded({ key, data: next, hidden: next.retainers.length === 0 });
      },
      (error) => {
        if (current) setLoaded({ key, data: null, hidden: errorCode(error) === "report_trainee" });
      },
    );
    return () => {
      current = false;
    };
  }, [orgId, key]);

  if (settled?.hidden) return null;
  const data = settled?.data ?? null;
  const failed = settled !== null && data === null;
  const none = t("retainerPanel.noData");

  return (
    <section aria-labelledby="my-retainers-title" className="shrink-0 space-y-2 px-4 py-3 md:px-6">
      <h2 id="my-retainers-title" className="font-serif text-lg text-gray-900">
        {t("myRetainers.title")}
      </h2>
      {failed ? (
        <p role="alert" className="text-sm text-red-700">
          {t("myRetainers.couldNotLoad")}{" "}
          <button
            type="button"
            className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            onClick={() => setReload((value) => value + 1)}
          >
            {t("myRetainers.retry")}
          </button>
        </p>
      ) : !data ? (
        <div aria-busy="true" aria-label={t("myRetainers.loading")} className="space-y-2">
          {[0, 1].map((row) => (
            <div key={row} aria-hidden="true" className="h-4 w-2/3 animate-pulse rounded bg-app-surface" />
          ))}
        </div>
      ) : (
        <>
          <ul className="space-y-2">
            {data.retainers.map((row) => {
              const name = row.name ?? t("myRetainers.unnamed");
              const quarter = t("retainerPanel.quarterName", { number: row.quarter.number, year: String(row.quarter.year) });
              return (
                <li key={row.matter_id} className="min-w-0 break-words text-sm">
                  <Link
                    href={`/projects/${encodeURIComponent(row.project_id)}/matters/${encodeURIComponent(row.matter_id)}/panel`}
                    aria-label={t("myRetainers.open", { matter: name })}
                    className="block rounded text-gray-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <span className="font-medium">{name}</span>
                    <span className="text-gray-600">
                      {" · "}
                      {row.figures
                        ? t("myRetainers.figures", {
                            quarter,
                            received: row.figures.received,
                            median: row.figures.median_calendar_days === null ? none : String(row.figures.median_calendar_days),
                          })
                        : none}
                      {" · "}
                      {t("myRetainers.upcoming", { count: row.upcoming_90_days })}
                    </span>
                  </Link>
                  {row.observations.length > 0 ? (
                    <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-gray-700">
                      {row.observations.map((entry, index) => (
                        <li key={index}>{observation(entry)}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {data.truncated ? <p className="text-xs text-gray-500">{t("myRetainers.truncated")}</p> : null}
          <p className="text-xs text-gray-500">{t("myRetainers.legend")}</p>
        </>
      )}
    </section>
  );
}
