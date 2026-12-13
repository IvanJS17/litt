"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientAssistantCap } from "@mike/contracts";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getClientAnswerCap, setClientAnswerCap } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";

type State = { status: "loading" } | { status: "hidden" } | { status: "failed" } | { status: "ready"; value: ClientAssistantCap };

const MAX_CAP = 2000;

/**
 * «Respuestas de Donna este mes: N de M» (docs/client-library.md): the assistant's OWN monthly cap of answers, apart from the
 * retainer's cap of requests, with the history of who changed it and when. Owners and editors who are not in training, and
 * administrators, change it; others who may open the library read it. Hidden for a person in training and for a matter that is
 * not a retainer. The server authorizes every change (it asks no second factor: the cap changes how much Donna says, not who can reach anything).
 */
export function ClientAnswerCap({ projectId }: { projectId: string }) {
  const t = useTranslations("clientAnswerCap");
  const format = useFormatter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let current = true;
    getClientAnswerCap(projectId).then(
      (value) => {
        if (!current) return;
        setState(value.retainer ? { status: "ready", value } : { status: "hidden" });
        setDraft(String(value.monthly_cap));
      },
      (error) => current && setState(errorCode(error) === "client_library_trainee" ? { status: "hidden" } : { status: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [projectId, reloads]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const cap = Number(draft);
    if (draft.trim() === "" || !Number.isInteger(cap) || cap < 0 || cap > MAX_CAP) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setBusy(true);
    setNotice(null);
    try {
      const value = await setClientAnswerCap(projectId, cap);
      setState({ status: "ready", value });
      setDraft(String(value.monthly_cap));
      setNotice(value.changed ? t("saved") : t("unchanged"));
    } catch (error) {
      notifyError(error, { action: t("couldNotChange"), onRetry: () => void save(event) });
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
    <section aria-labelledby="client-answer-cap-title" className={panel}>
      <h2 id="client-answer-cap-title" className="font-serif text-lg text-gray-900">
        {t("title")}
      </h2>
      <p className="text-base font-medium text-gray-900" data-testid="answer-cap-usage">
        {t("usage", { used: value.used, cap: value.monthly_cap })}
      </p>
      <p className="text-sm text-gray-600">{t("subtitle")}</p>
      {value.is_default ? <p className="text-sm text-gray-600">{t("defaultNote", { cap: value.default_cap })}</p> : null}
      {value.monthly_cap === 0 ? <p className="text-sm font-medium text-gray-900">{t("zeroNote")}</p> : null}
      {value.can_write ? (
        <form onSubmit={save} noValidate className="flex flex-wrap items-end gap-3">
          <div className="w-32">
            <FieldLabel htmlFor="client-answer-cap-input">{t("inputLabel")}</FieldLabel>
            <FormTextInput
              id="client-answer-cap-input"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_CAP}
              step={1}
              value={draft}
              disabled={busy}
              aria-invalid={invalid ? true : undefined}
              onChange={(event) => {
                setDraft(event.target.value);
                setInvalid(false);
              }}
            />
          </div>
          <PillButtonUI type="submit" tone="black" size="sm" disabled={busy}>
            {busy ? t("saving") : t("save")}
          </PillButtonUI>
        </form>
      ) : (
        <p className="text-sm text-gray-600">{t("readOnly")}</p>
      )}
      {invalid ? (
        <p role="alert" className="text-sm text-red-700">
          {t("invalid", { max: MAX_CAP })}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-gray-900">
          {notice}
        </p>
      ) : null}
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-gray-900">{t("historyTitle")}</h3>
        {value.history.length === 0 ? (
          <p className="text-xs text-gray-500">{t("historyEmpty")}</p>
        ) : (
          <ul className="space-y-0.5 text-xs text-gray-600">
            {value.history.map((row, index) => (
              <li key={`${row.changed_at}-${index}`}>
                {t("historyRow", {
                  cap: row.monthly_cap,
                  name: row.changed_by_name ?? t("unknownPerson"),
                  date: format.dateTime(new Date(row.changed_at), { dateStyle: "medium", timeStyle: "short" }),
                })}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
