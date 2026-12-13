"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientWhatsappDoorSwitch } from "@mike/contracts";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getClientWhatsappSwitch, setClientWhatsappSwitch } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";

type State = { status: "loading" } | { status: "hidden" } | { status: "failed" } | { status: "ready"; value: ClientWhatsappDoorSwitch };

/**
 * «Donna responde en este grupo» (docs/client-library.md): whether Donna may answer in the matter's WhatsApp group when an
 * authorized person of the client mentions her or replies to her. Off by default. Owners and editors who are not in training
 * change it (the server asks the second factor when the account has one); others who may open the library read it. Everyone
 * in the group reads what Donna writes there, and the page says so next to the switch.
 */
export function ClientWhatsappSwitch({ projectId }: { projectId: string }) {
  const t = useTranslations("clientWhatsappSwitch");
  const format = useFormatter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let current = true;
    getClientWhatsappSwitch(projectId).then(
      (value) => current && setState(value.retainer ? { status: "ready", value } : { status: "hidden" }),
      (error) => current && setState(errorCode(error) === "client_library_trainee" ? { status: "hidden" } : { status: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [projectId, reloads]);

  async function change(enabled: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const value = await setClientWhatsappSwitch(projectId, enabled);
      setState({ status: "ready", value });
      setNotice(enabled ? t("turnedOn") : t("turnedOff"));
    } catch (error) {
      notifyError(error, { action: t("couldNotChange"), onRetry: () => void change(enabled) });
    } finally {
      setBusy(false);
    }
  }

  if (state.status === "hidden") return null;
  const panel = `${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`;
  if (state.status === "loading") return <section className={panel} aria-busy="true" aria-label={t("loading")} />;
  if (state.status === "failed")
    return (
      <section className={panel} role="alert">
        <p className="text-sm text-red-700">{t("couldNotLoad")}</p>
        <PillButtonUI type="button" tone="white" size="sm" onClick={() => setReloads((count) => count + 1)}>
          {t("retry")}
        </PillButtonUI>
      </section>
    );

  const { value } = state;
  return (
    <section aria-labelledby="client-whatsapp-switch-title" className={panel}>
      <h2 id="client-whatsapp-switch-title" className="font-serif text-lg text-gray-900">
        {t("title")}
      </h2>
      <p className="text-sm text-gray-600">{t("subtitle")}</p>
      <p className="text-sm font-medium text-gray-900">{t("warning")}</p>
      <label className="flex items-center gap-3 text-sm text-gray-900">
        <input
          type="checkbox"
          role="switch"
          checked={value.enabled}
          disabled={!value.can_write || busy}
          onChange={(event) => void change(event.target.checked)}
          className="h-4 w-4"
        />
        <span>
          {t("label")}: <strong>{value.enabled ? t("on") : t("off")}</strong>
        </span>
      </label>
      {value.changed_at ? <p className="text-xs text-gray-500">{t("changedAt", { date: format.dateTime(new Date(value.changed_at), { dateStyle: "medium" }) })}</p> : null}
      {!value.can_write ? <p className="text-sm text-gray-600">{t("readOnly")}</p> : null}
      {notice ? (
        <p role="status" className="text-sm text-gray-900">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
