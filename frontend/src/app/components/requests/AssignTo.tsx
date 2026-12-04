"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import type { MatterRequestAssignee, MatterRequestDetail, MatterRequestLevel } from "@mike/contracts";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { updateMatterRequest } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";
import { Field, SELECT_CLASS, useRequestWords } from "./requestFields";
import { REQUEST_LEVELS } from "./requestOptions";

type Props = {
  projectId: string;
  matterId: string;
  request: MatterRequestDetail;
  /** The matter's owners and editors: nobody else can be chosen. */
  assignees: MatterRequestAssignee[];
  onChanged: (next: MatterRequestDetail) => void;
  onStale: () => void;
};

/**
 * «Asignar a…» inside the matter. The lawyer chooses the person (nothing is
 * chosen for them) and confirms; it uses the request's own `PATCH` with the
 * version read, so a change made meanwhile answers 409 and nothing is written.
 * A person outside the matter is not in the list: adding a member is a separate
 * step with its own confirmation.
 */
export function AssignTo({ projectId, matterId, request, assignees, onChanged, onStale }: Props) {
  const t = useTranslations();
  const words = useRequestWords();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [level, setLevel] = useState<MatterRequestLevel | "">("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const mfa = useMfaStepUp();
  const [done, setDone] = useState<string | null>(null);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  function close() {
    setOpen(false);
    setUserId("");
    setLevel("");
    setConflict(false);
  }

  async function assign() {
    if (busy || !userId || !level) return;
    setBusy(true);
    setConflict(false);
    try {
      const next = await mfa.run(() =>
        updateMatterRequest(projectId, matterId, request.id, {
          version: request.version,
          assignee_user_id: userId,
          assignee_level: level,
        }),
      );
      setDone(words.person(assignees.find((person) => person.user_id === userId)));
      close();
      onChanged(next);
    } catch (error) {
      if (errorCode(error) === "request_version_conflict") {
        setConflict(true);
        onStale();
      } else notifyError(error, { action: tRef.current("donna.assign.couldNotSave") });
    } finally {
      setBusy(false);
    }
  }

  if (assignees.length === 0) return null;

  return (
    <div className="min-w-0 space-y-2">
      {mfa.popup}
      {!open ? (
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {done ? (
            <p role="status" className="text-xs text-gray-600">
              {t("donna.assign.done", { name: done })}
            </p>
          ) : null}
          <PillButtonUI
            type="button"
            tone="white"
            size="normal"
            className="pointer-coarse:min-h-11"
            onClick={() => {
              setDone(null);
              setOpen(true);
            }}
          >
            {t("donna.assign.button")}
          </PillButtonUI>
        </div>
      ) : (
        <div role="group" aria-label={t("donna.assign.button")} className="min-w-0 space-y-2">
          <p className="text-xs text-gray-600">{t("donna.assign.note")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id={`${id}-person`} label={t("donna.assign.person")}>
              <select
                id={`${id}-person`}
                className={SELECT_CLASS}
                value={userId}
                disabled={busy}
                onChange={(event) => {
                  const next = event.target.value;
                  setUserId(next);
                  setLevel(next ? (assignees.find((person) => person.user_id === next)?.suggested_level ?? "") : "");
                }}
              >
                <option value="">{t("donna.assign.choosePerson")}</option>
                {assignees.map((person) => (
                  <option key={person.user_id} value={person.user_id}>
                    {person.load_status
                      ? t("requests.load.optionWithStatus", {
                          name: words.person(person),
                          status: t(`requests.load.status.${person.load_status}`),
                        })
                      : words.person(person)}
                  </option>
                ))}
              </select>
            </Field>
            <Field id={`${id}-level`} label={t("requests.fields.level")}>
              <select
                id={`${id}-level`}
                className={SELECT_CLASS}
                value={level}
                disabled={busy || !userId}
                onChange={(event) => setLevel(event.target.value as MatterRequestLevel)}
              >
                <option value="" disabled>
                  {t("requests.fields.chooseLevel")}
                </option>
                {REQUEST_LEVELS.map((option) => (
                  <option key={option} value={option}>
                    {words.level(option)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {conflict ? (
            <p role="alert" className="text-sm text-red-700">
              {t("donna.assign.changed")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={close}>
              {t("donna.assign.cancel")}
            </TextButtonUI>
            <PillButtonUI
              type="button"
              tone="black"
              size="normal"
              className="pointer-coarse:min-h-11"
              disabled={busy || !userId || !level}
              aria-busy={busy}
              onClick={() => void assign()}
            >
              {busy ? t("donna.assign.assigning") : t("donna.assign.confirm")}
            </PillButtonUI>
          </div>
        </div>
      )}
    </div>
  );
}
