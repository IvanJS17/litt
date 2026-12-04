"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { GlassCardUI } from "@mike/ui";
import type { PersonTeamLoad } from "@mike/contracts";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import { getTeamLoad } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * The open requests of each person of the firm, in Ajustes del despacho >
 * General, for owners and admins (docs/person-capacity.md, "Load"). Numbers
 * only: the server sends no title, no matter name and no request, and hides a
 * count of 1 or 2 as "fewer than 3". Opening the section is recorded in the
 * firm's audit log. It counts requests, not hours, and is not a performance review.
 */
export function PersonTeamLoadSettings({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const headingId = useId();
  const [load, setLoad] = useState<PersonTeamLoad | null>(null);
  const [failed, setFailed] = useState(false);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  useEffect(() => {
    let current = true;
    Promise.resolve()
      .then(() => getTeamLoad(orgId))
      .then(
        (next) => {
          if (current) setLoad(next);
        },
        (error) => {
          if (!current) return;
          setFailed(true);
          notifyError(error, { action: tRef.current("requests.load.couldNotLoad") });
        },
      );
    return () => {
      current = false;
    };
  }, [orgId]);

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <SettingsHeading id={headingId}>{t("requests.load.title")}</SettingsHeading>
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <SettingsDescription>{t("requests.load.help")}</SettingsDescription>
        </SettingsRow>
        {failed ? (
          <SettingsRow layout="stacked">
            <p role="alert" className="text-sm text-red-700">
              {t("requests.load.couldNotLoad")}
            </p>
          </SettingsRow>
        ) : !load ? (
          <SettingsRow layout="stacked">
            <div className="h-24 animate-pulse rounded-xl bg-app-surface" aria-hidden="true" />
          </SettingsRow>
        ) : load.people.length === 0 ? (
          <SettingsRow layout="stacked">
            <p className="text-sm text-gray-700">{t("requests.load.empty")}</p>
          </SettingsRow>
        ) : (
          <SettingsRow layout="stacked">
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-sm">
                <caption className="sr-only">{t("requests.load.title")}</caption>
                <thead>
                  <tr className="text-xs text-gray-500">
                    <th scope="col" className="py-1 pr-3 font-medium">{t("requests.load.colPerson")}</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">{t("requests.load.colOpen")}</th>
                    <th scope="col" className="px-2 py-1 text-right font-medium">{t("requests.load.colCapacity")}</th>
                    <th scope="col" className="px-2 py-1 font-medium">{t("requests.load.colStatus")}</th>
                  </tr>
                </thead>
                <tbody>
                  {load.people.map((person) => (
                    <tr key={person.user_id} className="align-top">
                      <th scope="row" className="break-words py-1 pr-3 text-left font-normal text-gray-900">
                        {person.display_name ?? person.email ?? t("requests.capacity.unnamed")}
                      </th>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {person.count_hidden || person.open_count === null
                          ? t("requests.load.fewerThanThree")
                          : person.open_count}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {person.open_cap ?? t("requests.load.noCapacity")}
                      </td>
                      <td className="px-2 py-1">
                        {person.status ? t(`requests.load.status.${person.status}`) : t("requests.load.statusNone")}
                      </td>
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
