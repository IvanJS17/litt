"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { MatterLawAlerts } from "@mike/contracts";
import { useAuth } from "@/app/contexts/AuthContext";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { decideLawAlert, getMatterLawAlerts, setMatterLawAlerts } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";
import { LawAlertCard } from "./LawAlertCard";
import { useLawAlertWords } from "./lawAlertText";
import { profileHref } from "./radarOptions";

const CONNECTORS_HREF = "/settings/connectors";
const LINK_CLASS =
  "rounded underline hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
// What the server answers when a switch is not ready: the screen already says what is missing, so nothing is shown as an error.
const NOT_READY = new Set(["law_alert_profile_missing", "law_alert_switch_off"]);

/**
 * «Cambios de ley» inside the iguala's Radar section: whether the radar is on
 * and who reviews it, the query the last review sent, the alerts to review and
 * the folded list the filter set aside. It never says «no changes» unless a
 * review really came back: a failed or missing review says so, with its cause.
 * Reading is for the whole team; deciding and switching follow the server.
 */
export function LawAlerts({ projectId, matterId }: { projectId: string; matterId: string }) {
  const t = useTranslations();
  const { user } = useAuth();
  const { day, moment } = useLawAlertWords();
  const [data, setData] = useState<MatterLawAlerts | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  useEffect(() => {
    let current = true;
    setData(null);
    setLoadFailed(false);
    getMatterLawAlerts(projectId, matterId).then(
      (next) => {
        if (current) setData(next);
      },
      (error) => {
        if (!current) return;
        setLoadFailed(true);
        notifyError(error, { action: tRef.current("lawAlerts.couldNotLoad") });
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, matterId, reload]);

  // After a click the screen reads again: the state of every alert is the server's.
  const refresh = useCallback(async () => {
    try {
      setData(await getMatterLawAlerts(projectId, matterId));
    } catch (error) {
      notifyError(error, { action: tRef.current("lawAlerts.couldNotLoad") });
    }
  }, [projectId, matterId]);

  async function decide(alertId: string, verb: "accept" | "dismiss", reason?: string) {
    setBusyId(alertId);
    setNote(null);
    try {
      await decideLawAlert(projectId, matterId, alertId, verb, reason);
      await refresh();
    } catch (error) {
      if (errorCode(error) === "law_alert_not_pending") {
        setNote(t("lawAlerts.actions.alreadyDecided"));
        await refresh();
      } else notifyError(error, { action: t("lawAlerts.actions.couldNotAct") });
    } finally {
      setBusyId(null);
    }
  }

  async function turn(on: boolean) {
    setSwitching(true);
    setNote(null);
    try {
      await setMatterLawAlerts(projectId, matterId, on);
      await refresh();
    } catch (error) {
      const code = errorCode(error);
      if (code && NOT_READY.has(code)) await refresh();
      else notifyError(error, { action: t("lawAlerts.switch.couldNotChange") });
    } finally {
      setSwitching(false);
    }
  }

  const heading = (
    <div className="space-y-1">
      <h2 id="law-alerts-title" className="font-serif text-lg text-gray-900">
        {t("lawAlerts.title")}
      </h2>
      <p className="text-sm text-gray-600">{t("lawAlerts.subtitle")}</p>
    </div>
  );
  const section = (children: React.ReactNode, busy = false) => (
    <section
      id="cambios-de-ley"
      aria-labelledby="law-alerts-title"
      aria-busy={busy || undefined}
      className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} scroll-mt-4 space-y-4 p-4 md:p-5`}
    >
      {heading}
      {children}
    </section>
  );

  if (loadFailed)
    return section(
      <div className="space-y-2">
        <p role="alert" className="text-sm text-red-700">
          {t("lawAlerts.couldNotLoad")}
        </p>
        <PillButtonUI type="button" tone="white" size="sm" onClick={() => setReload((value) => value + 1)}>
          {t("lawAlerts.retry")}
        </PillButtonUI>
      </div>,
    );
  if (!data)
    return section(
      <div role="status" aria-label={t("lawAlerts.loading")} className="space-y-2">
        <SkeletonLine className="h-4 w-2/3" />
        <SkeletonLine className="h-4 w-1/2" />
        <SkeletonLine className="h-16 w-full" />
      </div>,
      true,
    );
  if (!data.retainer) return null;

  const { status } = data;
  const names = new Map(data.people.map((person) => [person.user_id, person.name] as const));
  const name = data.titular_name;
  const isTitular = !!user && status.titular_user_id === user.id;
  const pending = data.alerts.filter((alert) => alert.status === "pending");
  const decided = data.alerts.filter((alert) => alert.status !== "pending");
  const on = status.state !== "off";

  const failure = status.last_failure;
  const cause = failure
    ? t(`lawAlerts.cause.${failure.code}`, { name: name ?? t("lawAlerts.history.unknownPerson") })
    : null;
  const needsConnection = failure?.code === "no_connection" || failure?.code === "revoked";

  // Counts only, so the lawyer can judge how useful the radar is for this client; nothing is turned off by them.
  const { stats } = data;
  const statsTotal = stats.accepted + stats.dismissed + stats.pending + stats.filtered_out + stats.unclassified;
  const statsLine =
    statsTotal > 0
      ? [
          t("lawAlerts.stats.line", {
            total: statsTotal,
            accepted: stats.accepted,
            dismissed: stats.dismissed,
            pending: stats.pending + stats.unclassified,
          }),
          stats.filtered_out > 0 ? t("lawAlerts.stats.filtered", { count: stats.filtered_out }) : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  let statusBlock: React.ReactNode;
  switch (status.state) {
    case "off":
      statusBlock = <p className="text-sm text-gray-700">{t("lawAlerts.status.off")}</p>;
      break;
    case "needs_profile":
      statusBlock = (
        <>
          <p className="text-sm font-medium text-gray-900">{t("lawAlerts.status.needsProfile")}</p>
          <Link href={`${profileHref(projectId, matterId)}#giro-y-materias`} className={`text-sm text-gray-700 ${LINK_CLASS}`}>
            {t("lawAlerts.status.needsProfileLink")}
          </Link>
        </>
      );
      break;
    case "paused":
      statusBlock = (
        <>
          <p className="text-sm font-medium text-gray-900">{t("lawAlerts.status.paused")}</p>
          <p className="text-sm text-gray-700">{t(data.can_switch ? "lawAlerts.status.pausedCan" : "lawAlerts.status.pausedCannot")}</p>
        </>
      );
      break;
    case "unreviewed":
      statusBlock = (
        <>
          <p className="text-sm font-medium text-gray-900">
            {status.unreviewed_since ? t("lawAlerts.status.unreviewed", { date: day(status.unreviewed_since) }) : null}{" "}
            {t("lawAlerts.status.unverified")}
          </p>
          {cause ? <p className="text-sm text-gray-700">{cause}</p> : null}
          <p className="text-sm text-gray-700">
            {needsConnection ? (
              isTitular ? (
                <Link href={CONNECTORS_HREF} className={LINK_CLASS}>
                  {t("lawAlerts.fix.reconnectSelf")}
                </Link>
              ) : name ? (
                t("lawAlerts.fix.reconnectOther", { name })
              ) : (
                t("lawAlerts.fix.reconnectOtherUnknown")
              )
            ) : failure?.code === "switch_off" ? (
              t("lawAlerts.fix.firm")
            ) : failure?.code === "not_allowed" ? (
              t(data.can_switch ? "lawAlerts.status.pausedCan" : "lawAlerts.status.pausedCannot")
            ) : (
              t("lawAlerts.fix.retryTomorrow")
            )}
          </p>
        </>
      );
      break;
    case "waiting":
      // Nothing has run yet: no claim either way.
      statusBlock = <p className="text-sm text-gray-700">{t("lawAlerts.status.waiting")}</p>;
      break;
    case "ok":
      statusBlock = (
        <p className="text-sm text-gray-700">
          {status.last_ok_day ? t("lawAlerts.status.ok", { date: day(status.last_ok_day) }) : null}{" "}
          {pending.length === 0 ? t("lawAlerts.status.okEmpty") : null}
        </p>
      );
      break;
  }

  // The switch: one decision per step; what is missing is said before the button, never after a failed click.
  let control: React.ReactNode = null;
  if (data.can_switch) {
    if (on && status.state !== "paused") {
      control = (
        <PillButtonUI type="button" tone="white" size="sm" className="pointer-coarse:min-h-11" disabled={switching} onClick={() => void turn(false)}>
          {switching ? t("lawAlerts.switch.turningOff") : t("lawAlerts.switch.off")}
        </PillButtonUI>
      );
    } else if (!data.profile_ready) {
      control = (
        <p className="text-sm text-gray-700">
          {t("lawAlerts.switch.needProfile")}{" "}
          <Link href={`${profileHref(projectId, matterId)}#giro-y-materias`} className={LINK_CLASS}>
            {t("lawAlerts.switch.needProfileLink")}
          </Link>
        </p>
      );
    } else if (data.connection === "switch_off") {
      control = <p className="text-sm text-gray-700">{t("lawAlerts.switch.firmOff")}</p>;
    } else if (data.connection === "not_connected") {
      control = (
        <p className="text-sm text-gray-700">
          {t("lawAlerts.switch.connect")}{" "}
          <Link href={CONNECTORS_HREF} className={LINK_CLASS}>
            {t("lawAlerts.switch.connectLink")}
          </Link>
        </p>
      );
    } else {
      control = (
        <div className="space-y-2">
          <p className="text-sm text-gray-700">{t("lawAlerts.status.offCan")}</p>
          <PillButtonUI type="button" tone="black" size="sm" className="pointer-coarse:min-h-11" disabled={switching} aria-busy={switching} onClick={() => void turn(true)}>
            {switching ? t("lawAlerts.switch.turningOn") : t("lawAlerts.switch.on")}
          </PillButtonUI>
        </div>
      );
    }
  } else if (!on) {
    control = <p className="text-sm text-gray-500">{t("lawAlerts.status.offCannot")}</p>;
  }

  const card = (item: MatterLawAlerts["alerts"][number], setAside: boolean) => (
    <li key={item.id}>
      <LawAlertCard
        item={item}
        names={names}
        canWrite={data.can_write}
        setAside={setAside}
        busy={busyId === item.id}
        onAccept={() => void decide(item.id, "accept")}
        onDismiss={(reason) => void decide(item.id, "dismiss", reason)}
      />
    </li>
  );
  const folded = (title: string, items: MatterLawAlerts["alerts"], setAside: boolean, hint?: string) => (
    <details className="group space-y-2">
      <summary className="cursor-pointer rounded text-sm font-medium text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        {title}
      </summary>
      {hint ? <p className="text-xs text-gray-600">{hint}</p> : null}
      <ul className="space-y-3">{items.map((item) => card(item, setAside))}</ul>
    </details>
  );

  return section(
    <>
      <div className="space-y-1">
        {statusBlock}
        {on && status.titular_user_id && status.since_date ? (
          <p className="text-xs text-gray-600">
            {name ? t("lawAlerts.reviewer", { name, since: day(status.since_date) }) : t("lawAlerts.reviewerUnknown", { since: day(status.since_date) })}
          </p>
        ) : null}
        {statsLine ? <p className="text-xs text-gray-600">{statsLine}</p> : null}
        {on && data.last_query ? (
          <p className="break-words text-xs text-gray-600">
            {t("lawAlerts.query", { since: day(data.last_query.since), when: moment(data.last_query.consulted_at) })}
          </p>
        ) : null}
      </div>
      {control}
      {!data.can_write ? <p className="text-xs text-gray-500">{t("lawAlerts.readOnly")}</p> : null}
      <div aria-live="polite">{note ? <p className="text-sm text-gray-700">{note}</p> : null}</div>

      {pending.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-gray-900">{t("lawAlerts.list.pending")}</h3>
          <ul className="space-y-3">{pending.map((item) => card(item, false))}</ul>
        </div>
      ) : null}
      {decided.length > 0 ? folded(t("lawAlerts.list.decided", { count: decided.length }), decided, false) : null}
      {data.filtered.length > 0
        ? folded(t("lawAlerts.list.filtered", { count: data.filtered.length }), data.filtered, true, t("lawAlerts.list.filteredHint"))
        : null}
      {data.truncated ? <p className="text-xs text-gray-500">{t("lawAlerts.truncated")}</p> : null}
    </>,
  );
}

export default LawAlerts;
