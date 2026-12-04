"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UserAvatar } from "@/app/components/ui/user-avatar";
import { HistorySubjectIcon } from "./HistorySubjectIcon";
import { WarningPopup } from "@/app/components/popups/WarningPopup";
import { workflowDetailPath } from "@/app/components/workflows/workflowRoutes";
import { PillButtonUI, pillButtonUIClassName } from "@mike/ui";
import { ChevronDown } from "lucide-react";
import { Modal } from "@/app/components/modals/Modal";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { resolveDocumentViewType } from "@/app/lib/documentViewType";
import type { PanelDocument } from "@/app/components/shared/types";
import {
  getDocument,
  getWorkflow,
  openOrgPrivateContent,
  closeOrgPrivateContent,
  MikeApiError,
  type AuditEvent,
} from "@/app/lib/mikeApi";
import { knownErrorCodeMessage } from "@/app/lib/userFacingError";
import {
  auditAction,
    auditActor,
  auditDestination,
  auditActorIsSystem,
  auditDetailFields,
    auditPrivateAccess,
  auditSubject,
  auditWorkspace,
    auditStatusLabel,
  auditSubjectEmail,
  auditSubjectIsPerson,
  auditSummary,
  auditSurfaceLabel,
  auditSurfaceLabels,
  auditTimestamp,
} from "./auditPresentation";
import { useFormatter, useTranslations } from "next-intl";
import type { DateFormatter } from "@/app/lib/dateText";

const DocumentContent = lazy(() =>
  import("@/app/components/shared/DocumentContent").then((module) => ({
    default: module.DocumentContent,
  })),
);

export function HistoryEventModal({
  title,
  event,
  personal,
  initialPreview = false,
  onClose,
  onAccessChange,
}: {
  title: string;
  event: AuditEvent;
  personal: boolean;
  initialPreview?: boolean;
  onClose: () => void;
  onAccessChange?: (hasAccess: boolean) => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const router = useRouter();
  const privateAccess = personal ? null : auditPrivateAccess(event);
  const documentId =
    event.document_id ??
    (privateAccess?.kind === "document" ? privateAccess.item_id : null);
  const [preview, setPreview] = useState(
    initialPreview && Boolean(documentId) && !privateAccess,
  );
  const [hasAccess, setHasAccess] = useState(
    privateAccess?.has_access ?? false,
  );
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [document, setDocument] = useState<PanelDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!preview || !documentId) return;
    let current = true;
    void getDocument(documentId)
      .then((loaded) => {
        if (current)
          setDocument({
            document_id: loaded.id,
            title: loaded.filename,
            type: resolveDocumentViewType({
              filename: loaded.filename,
              fileType: loaded.file_type,
            }),
            version_id: loaded.current_version_id ?? undefined,
            version_number: loaded.active_version_number ?? undefined,
            metadata: [],
            quotes: [],
          });
      })
      .catch((cause: unknown) => {
        if (!current) return;
        setError(
          cause instanceof MikeApiError && cause.status === 403
            ? t("history.noAccessToDocument")
            : cause instanceof MikeApiError && cause.status === 404
              ? t("history.documentNoLongerAvailable")
              : knownErrorCodeMessage(
                  cause,
                  {},
                  t("history.documentNotOpened"),
                ),
        );
      });
    return () => {
      current = false;
    };
  }, [documentId, preview, attempt, t]);
  async function withAccess(action: () => void | Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      // Each explicit opening is logged before any content fetch or navigation.
      if (privateAccess && event.org_id) {
        await openOrgPrivateContent(
          event.org_id,
          privateAccess.kind,
          privateAccess.item_id,
        );
        if (!mounted.current) return;
        setHasAccess(true);
        onAccessChange?.(true);
      }
      if (mounted.current) await action();
    } catch (cause) {
      if (mounted.current)
        setActionError(privateAccessError(cause, t("history.itemNotOpened"), t));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const openPreview = () =>
    void withAccess(() => {
      setDocument(null);
      setError(null);
      setPreview(true);
    });
  async function endAccess() {
    if (!privateAccess || !event.org_id || pending.current) return;
    pending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await closeOrgPrivateContent(
        event.org_id,
        privateAccess.kind,
        privateAccess.item_id,
      );
      if (!mounted.current) return;
      setHasAccess(false);
      setDocument(null);
      onAccessChange?.(false);
    } catch (cause) {
      if (mounted.current)
        setActionError(privateAccessError(cause, t("history.accessNotEnded"), t));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const retryPreview = () => {
    setError(null);
    setAttempt((value) => value + 1);
  };
  const subject = auditSubject(event, t);
  const surfaceLabels = auditSurfaceLabels(t);
  const subjectEmail = auditSubjectEmail(event);
  const destination = auditDestination(event, t);
  const fields = [
    { label: t("history.description"), value: auditSummary(event, personal, t) },
    ...(!personal
      ? [
          {
            label: t("history.performedBy"),
            value: (
              <span className="flex max-w-full items-center justify-end gap-2">
                {!auditActorIsSystem(event) && (
                  <UserAvatar
                    photo={event.user_profile_photo}
                    name={event.user_display_name}
                    email={event.user_email}
                  />
                )}
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {`${auditActor(event, t)}${event.user_email && event.user_display_name ? ` (${event.user_email})` : ""}`}
                </span>
              </span>
            ),
          },
        ]
      : []),
    {
      label: subject.type,
      value:
        auditSubjectIsPerson(event) &&
        subject.name !== "-" ? (
          <span className="flex max-w-full items-center justify-end gap-2">
            <HistorySubjectIcon event={event} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {`${subject.name}${subjectEmail && subjectEmail !== subject.name ? ` (${subjectEmail})` : ""}`}
            </span>
          </span>
        ) : (
          subject.name
        ),
    },
    ...auditDetailFields(event, t, format).filter(
      (field) => !privateAccess || field.id !== "access",
    ),
    ...(subject.context &&
    subject.context !== (surfaceLabels[event.surface ?? ""] ?? event.surface)
      ? [{ label: t("history.location"), value: subject.context }]
      : []),
    ...(personal ? [{ label: t("history.workspace"), value: auditWorkspace(event, t) }] : []),
    { label: t("history.when"), value: auditTimestamp(event.created_at, true, t, format) },
    { label: t("history.status"), value: auditStatusLabel(event.status, t) },
    ...(privateAccess
      ? [{ label: t("history.access"), value: t("history.readOnlyLogged") }]
      : []),
    ...(event.surface
      ? [
          {
            label: t("history.application"),
            value: auditSurfaceLabel(event.surface, t),
          },
        ]
      : []),
    ...(event.model ? [{ label: t("history.model"), value: event.model }] : []),
  ];

  return (
    <>
      <Modal
        open
        onClose={onClose}
        size={preview ? "xl" : "md"}
        className={`[&>footer]:flex-wrap [&>footer>div]:flex-wrap [&>footer>div]:justify-end [&>footer_a]:whitespace-nowrap [&>footer_button]:whitespace-nowrap ${
          preview
            ? "h-[min(800px,calc(100dvh-2rem))]"
            : "h-auto max-h-[calc(100dvh-2rem)]"
        }`}
        breadcrumbs={[title, preview ? t("history.document") : t("history.eventDetails")]}
        primaryAction={
          preview
            ? error
              ? { label: t("history.tryAgain"), onClick: retryPreview }
              : undefined
            : documentId
              ? {
                  label: busy ? t("history.opening") : t("history.openDocument"),
                  onClick: openPreview,
                  disabled: busy,
                }
              : undefined
        }
        secondaryAction={
          preview
            ? { label: t("history.back"), onClick: () => setPreview(false) }
            : privateAccess && hasAccess
              ? {
                  label: t("history.endAccess"),
                  onClick: () => void endAccess(),
                  disabled: busy,
                  variant: "secondary",
                }
              : undefined
        }
        footerStatus={
          !preview && (destination || privateAccess?.kind === "workflow") ? (
            privateAccess ? (
              <PillButtonUI
                tone={documentId ? "white" : "black"}
                disabled={busy}
                onClick={() =>
                  void withAccess(async () => {
                    const href =
                      destination?.href ??
                      workflowDetailPath(
                        await getWorkflow(privateAccess.item_id),
                      );
                    if (mounted.current) router.push(href);
                  })
                }
              >
                {busy ? t("history.opening") : (destination?.label ?? t("history.openWorkflow"))}
              </PillButtonUI>
            ) : destination ? (
              <Link
                href={destination.href}
                className={pillButtonUIClassName({
                  tone: documentId ? "white" : "black",
                  size: "normal",
                })}
              >
                {destination.label}
              </Link>
            ) : undefined
          ) : undefined
        }
      >
        {preview && documentId ? (
          <HistoryDocumentPreview document={document} error={error} />
        ) : (
          <div
            data-modal-scroll="vertical"
            className="min-h-0 overflow-y-auto pb-5"
          >
            <h2 className="font-serif text-2xl text-gray-900 [overflow-wrap:anywhere]">
              {auditAction(event, t)}
            </h2>
            <div className="mt-4 rounded-xl bg-gray-100 p-4">
              <table
                className="w-full table-fixed text-left"
                aria-label={t("history.eventDetails")}
              >
                <tbody className="divide-y divide-border">
                  {fields.map(({ label, value }) => (
                    <tr key={label}>
                      <th
                        scope="row"
                        className="w-1/3 py-2 pr-4 align-middle text-xs font-normal text-gray-500 [overflow-wrap:anywhere]"
                      >
                        {label}
                      </th>
                      <td className="py-2 text-right align-middle whitespace-pre-wrap text-sm text-gray-800 [overflow-wrap:anywhere]">
                        {value}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details className="group mt-5">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded text-xs text-gray-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus [&::-webkit-details-marker]:hidden">
                <ChevronDown
                  aria-hidden="true"
                  className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                />
                {t("history.technicalDetails")}
              </summary>
              <div className="mt-3 rounded-xl bg-gray-100 p-4">
                <table
                  className="w-full table-fixed text-left"
                  aria-label={t("history.technicalDetails")}
                >
                  <tbody className="divide-y divide-border">
                    {Object.entries({
                      "Event ID": event.id,
                      "Event code": event.action,
                      "Recorded title": event.title,
                      "Organization ID": event.org_id,
                      "Project ID": event.project_id,
                      "Document ID": event.document_id,
                      "Chat ID": event.chat_id,
                      "Review ID": event.review_id,
                      ...(event.detail && Object.keys(event.detail).length
                        ? { Metadata: event.detail }
                        : {}),
                    })
                      .filter(([, value]) => value != null)
                      .map(([label, value]) => (
                        <tr key={label}>
                          <th
                            scope="row"
                            className="w-1/3 py-2 pr-4 align-top text-xs font-normal text-gray-500 [overflow-wrap:anywhere]"
                          >
                            {label}
                          </th>
                          <td className="py-2 text-right align-top whitespace-pre-wrap text-xs text-gray-700 [overflow-wrap:anywhere]">
                            {typeof value === "object"
                              ? JSON.stringify(value, null, 2)
                              : String(value)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        )}
      </Modal>
      <WarningPopup
        open={Boolean(actionError)}
        title={t("history.accessUnavailable")}
        message={actionError}
        onClose={() => setActionError(null)}
      />
    </>
  );
}

function DocumentLoading() {
  const t = useTranslations();
  return (
    <div
      role="status"
      aria-label={t("history.loadingDocument")}
      className="flex-1 space-y-4 p-4"
    >
      <SkeletonLine className="w-48" />
      <SkeletonLine className="w-full" />
      <SkeletonLine className="w-3/4" />
    </div>
  );
}

function HistoryDocumentPreview({
  document,
  error,
}: {
  document: PanelDocument | null;
  error: string | null;
}) {
  if (error)
    return (
      <div className="flex flex-1 items-center justify-center">
        <p role="alert" className="text-center text-sm text-gray-500">
          {error}
        </p>
      </div>
    );
  if (!document) return <DocumentLoading />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense fallback={<DocumentLoading />}>
        <DocumentContent
          document={document}
          mode={{ kind: "document" }}
          canEdit={false}
          cacheBytes={false}
        />
      </Suspense>
    </div>
  );
}

function privateAccessError(
  cause: unknown,
  fallback: string,
  t: (key: "history.noPermissionToItem" | "history.itemNoLongerAvailable") => string,
): string {
  if (cause instanceof MikeApiError) {
    if (cause.status === 403)
      return t("history.noPermissionToItem");
    if (cause.status === 404) return t("history.itemNoLongerAvailable");
  }
  return knownErrorCodeMessage(cause, {}, fallback);
}
