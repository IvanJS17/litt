"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { UserCheck } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientLibraryAnswer, ClientLibraryPiece } from "@mike/contracts";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { MatterSectionNav } from "@/app/components/profile/MatterSectionNav";
import { EmptyState } from "@/app/components/ui/empty-state";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { useClientLibrary } from "@/app/hooks/useClientLibrary";
import { ClientAssistantTry } from "./ClientAssistantTry";
import { ClientAuthorizedPeople } from "./ClientAuthorizedPeople";
import { ClientAnswerCap } from "./ClientAnswerCap";
import { ClientDonnaConversations } from "./ClientDonnaConversations";
import { ClientWhatsappSwitch } from "./ClientWhatsappSwitch";
import { notifyError } from "@/app/lib/userFacingError";

/**
 * «Para el cliente» (docs/client-library.md): the document versions a lawyer of
 * a retainer matter allowed the client to read, with the version, who marked it
 * and when. A piece counts while its marked version is the document's current
 * one; when a newer version exists without a mark it is listed as «Versión nueva
 * sin marcar» and a lawyer marks the current version. Owners and editors who are
 * not in training change it; every other member reads it. Below it, «Quién puede preguntar»: the client's
 * people authorized to ask the assistant (ClientAuthorizedPeople), and, for those who may change the library,
 * «Probar como cliente» (ClientAssistantTry).
 */
export function MatterClientLibrary({ projectId, matterId }: { projectId: string; matterId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const { state, reload, mark, unmark, removeAnswer } = useClientLibrary(projectId, true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ClientLibraryPiece | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  // The row's own button leaves when its change lands, so focus goes to the list's heading, never to the page.
  // It is moved by an effect, which runs after the closing confirmation has handed focus back to its trigger
  // (a timer or a frame could run before that and lose to it).
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest) listHeading.current?.focus();
  }, [focusRequest]);
  const settled = (message: string) => {
    setNotice(message);
    setFocusRequest((count) => count + 1);
  };

  async function remove(piece: ClientLibraryPiece) {
    setBusy(piece.document_id);
    setNotice(null);
    try {
      await unmark(piece.document_id);
      settled(t("clientLibrary.removed"));
    } catch (error) {
      notifyError(error, { action: t("clientLibrary.couldNotUnmark"), onRetry: () => void remove(piece) });
    } finally {
      setBusy(null);
    }
  }

  async function removeLawyerAnswer(answer: ClientLibraryAnswer) {
    setBusy(answer.answer_id);
    setNotice(null);
    try {
      await removeAnswer(answer.answer_id);
      settled(t("clientLibraryAnswers.removed"));
    } catch (error) {
      notifyError(error, { action: t("clientLibraryAnswers.couldNotRemove"), onRetry: () => void removeLawyerAnswer(answer) });
    } finally {
      setBusy(null);
    }
  }

  async function allowCurrent(piece: ClientLibraryPiece) {
    setBusy(piece.document_id);
    setNotice(null);
    try {
      await mark(piece.document_id, piece.current_version_id);
      setConfirming(null);
      settled(t("clientLibrary.allowed"));
    } catch (error) {
      // The dialog stays open: its own button is the retry.
      notifyError(error, { action: t("clientLibrary.couldNotMark") });
    } finally {
      setBusy(null);
    }
  }

  const header = (
    <header className="space-y-2">
      <Link
        href={`/projects/${encodeURIComponent(projectId)}`}
        className="inline-block rounded text-xs text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {t("clientLibrary.backToMatter")}
      </Link>
      <MatterSectionNav projectId={projectId} matterId={matterId} current="client-library" />
      <div className="min-w-0">
        <h1 className="font-serif text-2xl text-gray-900">{t("clientLibrary.title")}</h1>
        <p className="mt-1 text-sm text-gray-600">{t("clientLibrary.subtitle")}</p>
      </div>
    </header>
  );

  let body;
  if (state.status === "failed") {
    body = (
      <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`} role="alert">
        <p className="text-sm text-red-700">{t("clientLibrary.couldNotLoad")}</p>
        <PillButtonUI type="button" tone="white" size="sm" onClick={reload}>
          {t("clientLibrary.retry")}
        </PillButtonUI>
      </section>
    );
  } else if (state.status === "loading") {
    body = (
      <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-4 p-5`} aria-busy="true" aria-label={t("clientLibrary.loading")}>
        {[0, 1, 2].map((row) => (
          <div key={row} className="space-y-2" aria-hidden="true">
            <div className="h-4 w-1/3 animate-pulse rounded bg-app-surface" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-app-surface" />
            <div className="h-3 w-2/5 animate-pulse rounded bg-app-surface" />
          </div>
        ))}
      </section>
    );
  } else if (state.status === "hidden") {
    body = (
      <section className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} p-5 md:p-6`}>
        <EmptyState
          icon={<UserCheck />}
          title={t("clientLibrary.unavailable.title")}
          description={t("clientLibrary.unavailable.description")}
        />
      </section>
    );
  } else {
    const { library } = state;
    body = (
      <section aria-labelledby="client-library-list" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
        <h2 id="client-library-list" ref={listHeading} tabIndex={-1} className="font-serif text-lg text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {t("clientLibrary.list.title")}
        </h2>
        {!library.can_write ? <p className="text-sm text-gray-600">{t("clientLibrary.readOnly")}</p> : null}
        {notice ? (
          <p role="status" className="text-sm text-gray-900">
            {notice}
          </p>
        ) : null}
        {library.pieces.length === 0 ? (
          <p className="text-sm text-gray-600">{t("clientLibrary.list.none")}</p>
        ) : (
          <ul className="space-y-4">
            {library.pieces.map((piece) => {
              const stale = piece.state !== "current";
              const edited = piece.state === "edited";
              return (
                <li key={piece.document_id} className="min-w-0 space-y-1 text-sm text-gray-800">
                  <p className="break-words font-medium text-gray-900">{piece.filename ?? t("clientLibrary.list.unnamed")}</p>
                  <p className="break-words text-xs text-gray-700">
                    {edited
                      ? `${t("clientLibrary.state.edited")} · ${t("clientLibrary.list.editedDetail", { number: piece.marked_version_number ?? "?" })}`
                      : stale
                      ? `${t("clientLibrary.state.newerVersion")} · ${t("clientLibrary.list.newerDetail", {
                          marked: piece.marked_version_number ?? "?",
                          current: piece.current_version_number ?? "?",
                        })}`
                      : `${t("clientLibrary.state.current")} · ${t("clientLibrary.list.version", { number: piece.marked_version_number ?? "?" })}`}
                  </p>
                  <p className="break-words text-xs text-gray-500">
                    {t("clientLibrary.list.markedBy", {
                      name: piece.marked_by_name ?? t("clientLibrary.list.unknownPerson"),
                      date: format.dateTime(new Date(piece.marked_at), { dateStyle: "medium", timeStyle: "short" }),
                    })}
                  </p>
                  {library.can_write ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {stale ? (
                        <PillButtonUI type="button" tone="black" size="sm" disabled={busy !== null} onClick={() => setConfirming(piece)}>
                          {t("clientLibrary.action.markCurrent")}
                        </PillButtonUI>
                      ) : null}
                      <PillButtonUI type="button" tone="white" size="sm" disabled={busy !== null} onClick={() => void remove(piece)}>
                        {busy === piece.document_id && !confirming ? t("clientLibrary.working") : t("clientLibrary.action.unmark")}
                      </PillButtonUI>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {library.answers.length > 0 || library.can_write ? (
          <div className="space-y-3 border-t border-gray-200 pt-4" data-testid="client-library-answers">
            <h3 className="text-sm font-medium text-gray-900">{t("clientLibraryAnswers.title")}</h3>
            {library.answers.length === 0 ? (
              <p className="text-sm text-gray-600">{t("clientLibraryAnswers.none")}</p>
            ) : (
              <ul className="space-y-4">
                {library.answers.map((answer) => (
                  <li key={answer.answer_id} className="min-w-0 space-y-1 text-sm text-gray-800">
                    <p className="break-words font-medium text-gray-900">{t("clientLibraryAnswers.row", { title: answer.title })}</p>
                    <p className="break-words text-xs text-gray-500">
                      {t("clientLibraryAnswers.approvedBy", {
                        name: answer.approved_by_name ?? t("clientLibrary.list.unknownPerson"),
                        date: format.dateTime(new Date(answer.approved_at), { dateStyle: "medium", timeStyle: "short" }),
                      })}
                    </p>
                    {library.can_write ? (
                      <div className="pt-1">
                        <PillButtonUI type="button" tone="white" size="sm" disabled={busy !== null} onClick={() => void removeLawyerAnswer(answer)}>
                          {busy === answer.answer_id ? t("clientLibraryAnswers.removing") : t("clientLibraryAnswers.remove")}
                        </PillButtonUI>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <main className="min-h-full px-4 py-6 md:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        {header}
        {body}
        {state.status === "ready" ? <ClientAuthorizedPeople projectId={projectId} /> : null}
        {state.status === "ready" ? <ClientWhatsappSwitch projectId={projectId} /> : null}
        {state.status === "ready" ? <ClientAnswerCap projectId={projectId} /> : null}
        {state.status === "ready" ? <ClientDonnaConversations projectId={projectId} matterId={matterId} /> : null}
        {state.status === "ready" && state.library.can_write ? <ClientAssistantTry projectId={projectId} /> : null}
      </div>
      <ConfirmPopup
        open={!!confirming}
        title={t("clientLibrary.confirm.title")}
        message={t("clientLibrary.confirm.message")}
        confirmLabel={t("clientLibrary.confirm.confirm")}
        confirmStatus={busy !== null && confirming ? "loading" : "idle"}
        cancelLabel={t("common.cancel")}
        onCancel={() => {
          if (busy === null) setConfirming(null);
        }}
        onConfirm={() => confirming && void allowCurrent(confirming)}
      />
    </main>
  );
}

export default MatterClientLibrary;
