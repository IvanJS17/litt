"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { PillButtonUI, TextButtonUI } from "@mike/ui";
import type { MatterRequestDetail, MatterRequestLevel, MatterRequestMemberCandidate } from "@mike/contracts";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { addRequestMember, listRequestMemberCandidates, updateMatterRequest } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";
import { Field, SELECT_CLASS, useRequestWords } from "./requestFields";
import { REQUEST_LEVELS } from "./requestOptions";

type Props = {
  projectId: string;
  matterId: string;
  request: MatterRequestDetail;
  /** The matter has a new member: read the list of people again. */
  onMemberAdded: () => void;
  onChanged: (next: MatterRequestDetail) => void;
  onStale: () => void;
};

/**
 * «Agregar al asunto y asignar», for the matter's owner or a firm admin only
 * (the screen shows it when the server says `can_add_member`; the server
 * decides again). The lawyer picks somebody of the firm who is not on the
 * matter, and a confirmation says what that gives them and reminds the checks
 * a firm makes before opening a matter to someone (conflict of interest, the
 * client's contract). Only then is the person added, always as an editor, and
 * the request assigned through the same `PATCH` as «Asignar a…».
 */
export function AddAndAssign({ projectId, matterId, request, onMemberAdded, onChanged, onStale }: Props) {
  const t = useTranslations();
  const words = useRequestWords();
  const id = useId();
  const mfa = useMfaStepUp();
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<MatterRequestMemberCandidate[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [userId, setUserId] = useState("");
  const [level, setLevel] = useState<MatterRequestLevel | "">("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "done" | "notAssigned"; name: string } | null>(null);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  const person = candidates?.find((one) => one.user_id === userId);

  function close() {
    setOpen(false);
    setAsking(false);
    setUserId("");
    setLevel("");
    setCandidates(null);
    setLoadFailed(false);
  }

  async function show() {
    setNote(null);
    setOpen(true);
    setLoadFailed(false);
    try {
      setCandidates((await listRequestMemberCandidates(projectId, matterId, request.id)).candidates);
    } catch (error) {
      setLoadFailed(true);
      notifyError(error, { action: tRef.current("donna.addMember.loadFailed") });
    }
  }

  async function confirm() {
    if (busy || !person || !level) return;
    setBusy(true);
    const name = words.person(person);
    try {
      await mfa.run(() => addRequestMember(projectId, matterId, request.id, { user_id: person.user_id, confirm: true }));
    } catch (error) {
      setBusy(false);
      setAsking(false);
      notifyError(error, { action: tRef.current("donna.addMember.couldNotAdd") });
      return;
    }
    onMemberAdded();
    try {
      const next = await mfa.run(() =>
        updateMatterRequest(projectId, matterId, request.id, {
          version: request.version,
          assignee_user_id: person.user_id,
          assignee_level: level,
        }),
      );
      setNote({ kind: "done", name });
      close();
      onChanged(next);
    } catch (error) {
      if (errorCode(error) === "request_version_conflict") {
        setNote({ kind: "notAssigned", name });
        close();
        onStale();
      } else {
        close();
        notifyError(error, { action: tRef.current("donna.assign.couldNotSave") });
      }
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      {mfa.popup}
      {!open ? (
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {note ? (
            <p role="status" className="text-xs text-gray-600">
              {t(note.kind === "done" ? "donna.addMember.done" : "donna.addMember.addedNotAssigned", { name: note.name })}
            </p>
          ) : null}
          <PillButtonUI type="button" tone="white" size="normal" className="pointer-coarse:min-h-11" onClick={() => void show()}>
            {t("donna.addMember.button")}
          </PillButtonUI>
        </div>
      ) : (
        <div role="group" aria-label={t("donna.addMember.button")} className="min-w-0 space-y-2">
          <p className="text-xs text-gray-600">{t("donna.addMember.note")}</p>
          {candidates && candidates.length === 0 ? <p className="text-sm text-gray-600">{t("donna.addMember.none")}</p> : null}
          {candidates && candidates.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id={`${id}-person`} label={t("donna.addMember.person")}>
                <select
                  id={`${id}-person`}
                  className={SELECT_CLASS}
                  value={userId}
                  disabled={busy}
                  onChange={(event) => {
                    const next = event.target.value;
                    setUserId(next);
                    setLevel(next ? (candidates.find((one) => one.user_id === next)?.suggested_level ?? "") : "");
                  }}
                >
                  <option value="">{t("donna.addMember.choosePerson")}</option>
                  {candidates.map((one) => (
                    <option key={one.user_id} value={one.user_id}>
                      {words.person(one)}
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
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={close}>
              {t("donna.addMember.cancel")}
            </TextButtonUI>
            {!loadFailed && candidates && candidates.length > 0 ? (
              <PillButtonUI
                type="button"
                tone="black"
                size="normal"
                className="pointer-coarse:min-h-11"
                disabled={busy || !person || !level}
                onClick={() => setAsking(true)}
              >
                {t("donna.addMember.continue")}
              </PillButtonUI>
            ) : null}
          </div>
        </div>
      )}
      <ConfirmPopup
        open={asking && person !== undefined}
        title={t("donna.addMember.confirmTitle", { name: person ? words.person(person) : "" })}
        message={t("donna.addMember.reminder", { name: person ? words.person(person) : "" })}
        confirmLabel={t("donna.addMember.confirm")}
        cancelLabel={t("donna.addMember.cancel")}
        confirmStatus={busy ? "loading" : "idle"}
        onConfirm={() => void confirm()}
        onCancel={() => (busy ? undefined : setAsking(false))}
      />
    </div>
  );
}
