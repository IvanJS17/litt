"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI, TextButtonUI } from "@mike/ui";
import type { WhatsappGroup, WhatsappProject, WhatsappQr, WhatsappStatus } from "@mike/contracts";
import { Modal } from "@/app/components/modals/Modal";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import {
  assignWhatsappGroup,
  getWhatsappQr,
  getWhatsappStatus,
  refreshWhatsappGroups,
  startWhatsappLink,
  unassignWhatsappGroup,
  unlinkWhatsapp,
} from "@/app/lib/mikeApi";
import { isStepUpCancelled } from "@/app/lib/stepUpRunner";
import { errorCode, notifyError } from "@/app/lib/userFacingError";
import { cn } from "@/app/lib/utils";

/** How often the page looks again while a code is shown, and while the number is linked. */
export const WAITING_POLL_MS = 3_000;
export const LINKED_POLL_MS = 30_000;
/** After asking for the group list, how long the worker is given to read it before the page looks (it looks every few seconds). */
export const GROUPS_REFRESH_LOOK_MS = 5_000;

/** The codes the server answers for a change, each with its own sentence in the catalog. */
const CODE_SENTENCES = {
  whatsapp_unavailable: "whatsapp.codes.unavailable",
  whatsapp_already_linked: "whatsapp.codes.alreadyLinked",
  whatsapp_unlinking: "whatsapp.codes.unlinking",
  whatsapp_matter_not_eligible: "whatsapp.codes.matterNotEligible",
  whatsapp_group_not_found: "whatsapp.codes.groupNotFound",
} as const;
type SentenceKey = (typeof CODE_SENTENCES)[keyof typeof CODE_SENTENCES];

const SELECT_CLASS = cn("h-10", FORM_CONTROL_GLASS_CLASS);
const STEPS = ["s1", "s2", "s3", "s4", "s5"] as const;

/**
 * Ajustes del despacho › WhatsApp (docs/whatsapp.md), for owners and admins: link the firm's own
 * WhatsApp number by scanning a code (like «Dispositivos vinculados»), see whether it is
 * connected, and assign each group the number is in to one matter. A group with no matter is
 * ignored. The page says what LiTT reads and what it never reads, and how to set everything up.
 */
export function WhatsappSettings({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const mfa = useMfaStepUp();
  const headingId = useId();
  const selectId = useId();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const [status, setStatus] = useState<WhatsappStatus | null>(null);
  const [qr, setQr] = useState<WhatsappQr | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentence, setSentence] = useState<SentenceKey | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [assigning, setAssigning] = useState<WhatsappGroup | null>(null);
  const [chosen, setChosen] = useState("");

  const reload = useCallback(async () => {
    const next = await getWhatsappStatus(orgId);
    setStatus(next);
    // The code is asked for only while one can be shown.
    const waiting = next.session?.status === "starting" || next.session?.status === "waiting_qr";
    setQr(waiting ? await getWhatsappQr(orgId).catch(() => null) : null);
    return next;
  }, [orgId]);

  /** Looking again now (after a change) is a new pulse: the loop starts over at the pace the new state asks for. */
  const [pulse, setPulse] = useState(0);
  const loaded = useRef(false);
  const askedOnOpen = useRef(false);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lookTimer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      let delay = 0;
      try {
        const next = await reload();
        if (!current) return;
        loaded.current = true;
        setFailed(false);
        // Opening the page while the number is connected asks for the group list once; the server throttles, and a failure here is not worth saying.
        if (next.available && next.session?.status === "connected" && !askedOnOpen.current) {
          askedOnOpen.current = true;
          void refreshWhatsappGroups(orgId)
            .then(() => {
              lookTimer = setTimeout(() => void reload().catch(() => undefined), GROUPS_REFRESH_LOOK_MS);
            })
            .catch(() => undefined);
        }
        const state = next.session?.status;
        if (next.available && (state === "starting" || state === "waiting_qr")) delay = WAITING_POLL_MS;
        else if (next.available && (state === "connected" || state === "disconnected")) delay = LINKED_POLL_MS;
      } catch (error) {
        if (!current) return;
        // The first load that fails is said once; a later look that fails leaves the screen as it was.
        if (!loaded.current) {
          setFailed(true);
          notifyError(error, { action: tRef.current("whatsapp.couldNotLoad") });
        } else delay = LINKED_POLL_MS;
      }
      if (current && delay > 0) timer = setTimeout(() => void loop(), delay);
    };
    void loop();
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
      if (lookTimer) clearTimeout(lookTimer);
    };
  }, [reload, pulse, orgId]);

  async function run(action: () => Promise<void>, couldNot: "whatsapp.couldNotSave" | "whatsapp.couldNotLink" = "whatsapp.couldNotSave") {
    if (busy) return false;
    setBusy(true);
    setSentence(null);
    try {
      await action();
      return true;
    } catch (error) {
      // Declining the second-factor prompt is the person's choice: nothing is said, and the screen stays as it was.
      if (isStepUpCancelled(error)) return false;
      const code = errorCode(error);
      const known = code && code in CODE_SENTENCES ? CODE_SENTENCES[code as keyof typeof CODE_SENTENCES] : null;
      if (known) setSentence(known);
      else notifyError(error, { action: tRef.current(couldNot) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const link = () =>
    run(async () => {
      await mfa.run(() => startWhatsappLink(orgId));
      setAnnouncement(t("whatsapp.announceLinking"));
      setPulse((value) => value + 1);
    }, "whatsapp.couldNotLink");

  const unlink = async () => {
    setConfirmUnlink(false);
    await run(async () => {
      await mfa.run(() => unlinkWhatsapp(orgId));
      setAnnouncement(t("whatsapp.announceUnlinked"));
      setPulse((value) => value + 1);
    });
  };

  const refreshGroups = () =>
    run(async () => {
      await refreshWhatsappGroups(orgId);
      setAnnouncement(t("whatsapp.announceRefreshing"));
      await new Promise((resolve) => setTimeout(resolve, GROUPS_REFRESH_LOOK_MS));
      await reload();
    });

  const openAssign = (group: WhatsappGroup) => {
    const matters = status?.projects ?? [];
    setSentence(null);
    setAssigning(group);
    // One decision: the current matter, or the only one there is, is already chosen.
    setChosen(group.project_id && matters.some((matter) => matter.project_id === group.project_id) ? group.project_id : matters.length === 1 ? matters[0]!.project_id : "");
  };

  const assign = async () => {
    const group = assigning;
    const matter = status?.projects.find((candidate) => candidate.project_id === chosen);
    if (!group || !matter) return;
    const done = await run(async () => {
      await mfa.run(() => assignWhatsappGroup(orgId, group.id, { project_id: matter.project_id }));
      setAnnouncement(t("whatsapp.announceAssigned"));
      setPulse((value) => value + 1);
    });
    if (done) setAssigning(null);
  };

  const stopReading = (group: WhatsappGroup) =>
    run(async () => {
      await mfa.run(() => unassignWhatsappGroup(orgId, group.id));
      setAnnouncement(t("whatsapp.announceUnassigned"));
      setPulse((value) => value + 1);
    });

  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City" });
  const session = status?.session ?? null;
  const state = session?.status ?? null;
  const showingCode = state === "starting" || state === "waiting_qr";
  const qrExpired = state === "disconnected" && session?.last_error === "qr_expired";
  const reconnecting = state === "disconnected" && !qrExpired;
  const matters: WhatsappProject[] = status?.projects ?? [];

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      {mfa.popup}
      <SettingsHeading id={headingId}>{t("whatsapp.title")}</SettingsHeading>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <SettingsDescription>{t("whatsapp.help")}</SettingsDescription>
        </SettingsRow>

        {failed ? (
          <SettingsRow layout="stacked">
            <p role="alert" className="text-sm text-red-700">
              {t("whatsapp.couldNotLoad")}
            </p>
          </SettingsRow>
        ) : !status ? (
          <SettingsRow layout="stacked">
            <div className="h-24 animate-pulse rounded-xl bg-app-surface" aria-hidden="true" />
          </SettingsRow>
        ) : !status.available ? (
          <SettingsRow layout="stacked">
            <div className="min-w-0 space-y-1" data-testid="whatsapp-unavailable">
              <h4 className="text-sm font-medium text-gray-900">{t("whatsapp.unavailable.title")}</h4>
              <SettingsDescription>{t("whatsapp.unavailable.body")}</SettingsDescription>
            </div>
          </SettingsRow>
        ) : (
          <>
            {state === "closed" && session ? (
              <SettingsRow layout="stacked">
                <div role="alert" data-testid="whatsapp-closed" className="min-w-0 space-y-1 rounded-xl bg-red-50 p-3 text-red-900">
                  <h4 className="text-sm font-medium">{t("whatsapp.closed.title")}</h4>
                  <p className="text-sm">{t(`whatsapp.closed.${session.closed_reason ?? "other"}`)}</p>
                  {session.closed_at ? <p className="text-sm">{t("whatsapp.closed.when", { when: when(session.closed_at) })}</p> : null}
                </div>
              </SettingsRow>
            ) : null}

            {session?.intake_problem === "storage" ? (
              <SettingsRow layout="stacked">
                <p role="alert" data-testid="whatsapp-intake-problem" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  {t("whatsapp.status.intakeStorage")}
                </p>
              </SettingsRow>
            ) : null}

            {session?.worker_stale ? (
              <SettingsRow layout="stacked">
                <p role="alert" data-testid="whatsapp-stale" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  {t("whatsapp.status.stale")}
                </p>
              </SettingsRow>
            ) : null}

            <SettingsRow layout="stacked">
              <div className="min-w-0 space-y-2">
                {state === null || state === "closed" || qrExpired ? (
                  <>
                    {qrExpired ? <p className="text-sm text-gray-900">{t("whatsapp.status.qrExpired")}</p> : null}
                    <PillButtonUI type="button" tone="black" size="normal" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void link()}>
                      {qrExpired ? t("whatsapp.link.newCode") : state === "closed" ? t("whatsapp.link.again") : t("whatsapp.link.action")}
                    </PillButtonUI>
                  </>
                ) : null}

                {showingCode ? (
                  <div className="space-y-2" data-testid="whatsapp-waiting">
                    <p className="text-sm font-medium text-gray-900">{state === "waiting_qr" && qr?.qr_svg ? t("whatsapp.status.waiting") : t("whatsapp.status.starting")}</p>
                    {qr?.qr_svg ? (
                      <>
                        {/* The code is drawn by the server as an SVG; as an image it can run nothing. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`data:image/svg+xml;utf8,${encodeURIComponent(qr.qr_svg)}`}
                          alt={t("whatsapp.link.qrAlt")}
                          width={224}
                          height={224}
                          className="size-56 max-w-full rounded-xl bg-surface-document p-2"
                        />
                        <h4 className="text-xs font-medium text-gray-900">{t("whatsapp.link.howTitle")}</h4>
                        <SettingsDescription>{t("whatsapp.link.how")}</SettingsDescription>
                        <SettingsDescription>{t("whatsapp.link.renews")}</SettingsDescription>
                      </>
                    ) : (
                      <div className="size-56 max-w-full animate-pulse rounded-xl bg-app-surface" aria-hidden="true" />
                    )}
                    <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void unlink()}>
                      {t("whatsapp.link.cancel")}
                    </TextButtonUI>
                  </div>
                ) : null}

                {state === "connected" && session ? (
                  <div className="space-y-1" data-testid="whatsapp-connected">
                    <p className="break-words text-sm font-medium text-gray-900">
                      {session.account_tail ? t("whatsapp.status.connectedNumber", { tail: session.account_tail }) : t("whatsapp.status.connected")}
                    </p>
                    {session.last_seen_at ? <SettingsDescription>{t("whatsapp.status.seen", { when: when(session.last_seen_at) })}</SettingsDescription> : null}
                  </div>
                ) : null}

                {reconnecting ? (
                  <p className="text-sm text-gray-900" data-testid="whatsapp-reconnecting">
                    {t("whatsapp.status.disconnected")}
                  </p>
                ) : null}

                {state === "connected" || reconnecting ? (
                  <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => setConfirmUnlink(true)}>
                    {t("whatsapp.unlink.action")}
                  </TextButtonUI>
                ) : null}

                {sentence && assigning === null ? (
                  <p role="status" className="text-sm text-gray-900">
                    {t(sentence)}
                  </p>
                ) : null}
              </div>
            </SettingsRow>

            {state === "connected" || reconnecting ? (
              <SettingsRow layout="stacked">
                <div className="min-w-0 space-y-2">
                  <h4 className="text-xs font-medium text-gray-900">{t("whatsapp.groups.title")}</h4>
                  <SettingsDescription>{t("whatsapp.groups.help")}</SettingsDescription>
                  <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void refreshGroups()}>
                    {t("whatsapp.groups.refresh")}
                  </TextButtonUI>
                  {status.groups.length === 0 ? (
                    <p className="text-sm text-gray-700">{t("whatsapp.groups.none")}</p>
                  ) : (
                    <ul className="space-y-3" aria-label={t("whatsapp.groups.title")}>
                      {status.groups.map((group) => (
                        <li key={group.id} className="min-w-0 space-y-1" data-testid="whatsapp-group">
                          <p className="break-words text-sm text-gray-900">
                            <span className="font-medium">{group.subject || "—"}</span>
                            <span className="text-gray-600"> · {t("whatsapp.groups.people", { count: group.participant_count })}</span>
                          </p>
                          <p className="break-words text-sm text-gray-700">
                            {group.project_id ? t("whatsapp.groups.assignedTo", { matter: group.matter_name ?? t("whatsapp.groups.matterHidden") }) : t("whatsapp.groups.unassigned")}
                          </p>
                          {group.project_id ? (
                            <p className="break-words text-sm text-gray-700" data-testid="whatsapp-group-last-message">
                              {group.last_message_at ? t("whatsapp.groups.lastMessage", { when: when(group.last_message_at) }) : t("whatsapp.groups.noMessages")}
                            </p>
                          ) : null}
                          {group.donna_not_run ? (
                            <p role="status" className="break-words text-sm text-gray-900">
                              {t(group.donna_not_run === "donna_key_missing" ? "whatsapp.groups.donnaNotRunKey" : "whatsapp.groups.donnaNotRunModel")}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap gap-2">
                            <TextButtonUI
                              type="button"
                              size="sm"
                              className="pointer-coarse:min-h-11"
                              aria-label={t(group.project_id ? "whatsapp.groups.changeFor" : "whatsapp.groups.assignFor", { group: group.subject })}
                              disabled={busy}
                              onClick={() => openAssign(group)}
                            >
                              {t(group.project_id ? "whatsapp.groups.change" : "whatsapp.groups.assign")}
                            </TextButtonUI>
                            {group.project_id ? (
                              <TextButtonUI
                                type="button"
                                size="sm"
                                className="pointer-coarse:min-h-11"
                                aria-label={t("whatsapp.groups.stopFor", { group: group.subject })}
                                disabled={busy}
                                onClick={() => void stopReading(group)}
                              >
                                {t("whatsapp.groups.stop")}
                              </TextButtonUI>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </SettingsRow>
            ) : null}

            <SettingsRow layout="stacked">
              <Guide open={state === null || state === "closed" || qrExpired} />
            </SettingsRow>
          </>
        )}
      </GlassCardUI>

      <ConfirmPopup
        open={confirmUnlink}
        title={t("whatsapp.unlink.title")}
        message={t("whatsapp.unlink.message")}
        confirmLabel={t("whatsapp.unlink.confirm")}
        confirmVariant="danger"
        onConfirm={() => void unlink()}
        onCancel={() => setConfirmUnlink(false)}
      />

      <Modal
        open={assigning !== null}
        onClose={() => setAssigning(null)}
        size="sm"
        className="h-auto"
        breadcrumbs={[t("whatsapp.dialog.title", { group: assigning?.subject ?? "" })]}
        primaryAction={{ label: t("whatsapp.dialog.confirm"), onClick: () => void assign(), disabled: busy || chosen === "" }}
        cancelAction={{ label: t("whatsapp.dialog.cancel"), onClick: () => setAssigning(null) }}
      >
        <div className="space-y-2 px-1 py-2">
          {matters.length === 0 ? (
            <SettingsDescription>{t("whatsapp.dialog.none")}</SettingsDescription>
          ) : (
            <>
              <FieldLabel htmlFor={selectId}>{t("whatsapp.dialog.matter")}</FieldLabel>
              <select id={selectId} className={SELECT_CLASS} value={chosen} disabled={busy} onChange={(event) => setChosen(event.target.value)}>
                <option value="">{t("whatsapp.dialog.placeholder")}</option>
                {matters.map((matter) => (
                  <option key={matter.project_id} value={matter.project_id}>
                    {matter.name}
                  </option>
                ))}
              </select>
              <SettingsDescription>{t("whatsapp.dialog.help")}</SettingsDescription>
            </>
          )}
          {sentence ? (
            <p role="status" className="text-sm text-gray-900">
              {t(sentence)}
            </p>
          ) : null}
        </div>
      </Modal>
    </section>
  );
}

/**
 * The setup guide: five steps, each with what to do and why, and what is optional;
 * then what LiTT reads, what it never reads and how far it goes for now. Open
 * while there is nothing linked, folded away once there is.
 */
function Guide({ open }: { open: boolean }) {
  const t = useTranslations();
  return (
    <details open={open} className="min-w-0 text-sm text-gray-700" data-testid="whatsapp-guide">
      <summary className="cursor-pointer text-xs font-medium text-gray-900">{t("whatsapp.guide.title")}</summary>
      <div className="mt-2 space-y-3">
        <SettingsDescription>{t("whatsapp.guide.intro")}</SettingsDescription>
        <ol className="list-decimal space-y-3 pl-5">
          {STEPS.map((step) => (
            <li key={step} className="min-w-0 space-y-0.5">
              <p className="break-words font-medium text-gray-900">{t(`whatsapp.guide.${step}.what`)}</p>
              <p className="break-words text-gray-700">{t(`whatsapp.guide.${step}.why`)}</p>
              {step === "s1" || step === "s2" ? (
                <p className="break-words text-gray-600">{t("whatsapp.guide.optional", { text: t(`whatsapp.guide.${step}.optional`) })}</p>
              ) : null}
            </li>
          ))}
        </ol>
        {(["reads", "never", "now"] as const).map((block) => (
          <div key={block} className="min-w-0 space-y-0.5">
            <h4 className="text-xs font-medium text-gray-900">{t(`whatsapp.guide.${block}.title`)}</h4>
            <p className="break-words text-gray-700">{t(`whatsapp.guide.${block}.body`)}</p>
          </div>
        ))}
      </div>
    </details>
  );
}
