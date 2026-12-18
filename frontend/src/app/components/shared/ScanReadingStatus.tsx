"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, RotateCcw, Scissors } from "lucide-react";
import { useTranslations } from "next-intl";
import { TextButtonUI } from "@mike/ui";
import { getScanReading, startScanReading, type ScanReadingState } from "@/app/lib/mikeApi";
import { describeError, notifyError } from "@/app/lib/userFacingError";

const POLL_MS = 4000;

/** An ocr_* code from the server, as something describeError can classify. */
function codeError(code: string | null): Error {
  return Object.assign(new Error(code ?? "ocr_unavailable"), { code: code ?? "ocr_unavailable" });
}

/**
 * Where a PDF stands with scan reading, for its current version. Reading is
 * automatic: opening the document starts it when it was never read (the server
 * decides and never starts one twice), and while it runs the person sees
 * "Leyendo escaneado…" with its progress when the service gives one. Nothing
 * is shown once it is read. A reading that failed, or that left pages unread,
 * offers "Volver a intentar". Without a key the existing "no text layer"
 * warning stays and this links to where the key is set. Decisions use the
 * server's `status` and `error_code`, never the translated text.
 */
export function ScanReadingStatus({
  documentId,
  onRead,
  onSplit,
}: {
  documentId: string;
  /** Called when a reading that was running has finished, so the page can refresh the document. */
  onRead?: (state: ScanReadingState) => void;
  /** Offers "Separar expediente" where the same key and edit rights allow it. */
  onSplit?: (status: ScanReadingState["status"]) => void;
}) {
  const t = useTranslations();
  const [state, setState] = useState<ScanReadingState | null>(null);
  const [starting, setStarting] = useState(false);
  const previous = useRef<ScanReadingState["status"] | null>(null);
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });

  const apply = useCallback(
    (next: ScanReadingState) => {
      const before = previous.current;
      previous.current = next.status;
      setState(next);
      if (before === "processing" && next.status === "ready") onReadRef.current?.(next);
      if (before === "processing" && next.status === "failed") {
        notifyError(codeError(next.error_code), { action: t("shared.scanReading.readAction") });
        onReadRef.current?.(next);
      }
    },
    [t],
  );

  useEffect(() => {
    const controller = new AbortController();
    previous.current = null;
    setState(null);
    getScanReading(documentId, controller.signal)
      .then(async (next) => {
        if (controller.signal.aborted) return;
        apply(next);
        // The first time the document is opened the reading starts by itself: the server starts it
        // only if none was made for these bytes (or the one made kept no word boxes).
        if (next.auto_start) {
          try {
            const started = await startScanReading(documentId, { auto: true });
            if (!controller.signal.aborted) apply(started);
          } catch {
            // The start did not reach the server: say so and offer the same retry as a failed reading.
            if (!controller.signal.aborted) apply({ ...next, status: "failed", error_code: null, auto_start: false });
          }
        }
      })
      .catch(() => {
        // The status is a convenience: a failed lookup leaves the page as it was.
      });
    return () => controller.abort();
  }, [documentId, apply]);

  const processing = state?.status === "processing";
  useEffect(() => {
    if (!processing) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      getScanReading(documentId, controller.signal)
        .then((next) => {
          if (!controller.signal.aborted) apply(next);
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [processing, documentId, apply]);

  const retry = async () => {
    setStarting(true);
    try {
      apply(await startScanReading(documentId));
    } catch (error) {
      notifyError(error, {
        action: t("shared.scanReading.readAction"),
        onRetry: () => void retry(),
      });
    } finally {
      setStarting(false);
    }
  };

  if (!state?.applicable) return null;
  const unread = (state.textless_page_count ?? 0) > 0;
  const canRetry =
    state.key_available && state.can_edit && (state.status === "failed" || (state.status === "ready" && unread));
  // Without a key the "no text layer" warning stays, and the person is told where the key is set.
  const needsKey = !state.key_available && unread && state.status !== "processing";
  // Splitting needs the same key and edit rights as reading, and waits for a running reading.
  const canSplit = !!onSplit && state.key_available && state.can_edit && state.status !== "processing";

  // Once the scan is read there is nothing to show.
  if (state.status === "ready" && !needsKey && !canRetry && !canSplit) return null;

  return (
    <div className="space-y-1.5">
      {state.status === "processing" ? (
        <p role="status" className="flex items-center gap-1.5 text-xs text-gray-600">
          <Loader2 aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin" />
          {state.progress
            ? t("shared.scanReading.readingProgress", { percent: state.progress })
            : t("shared.scanReading.reading")}
        </p>
      ) : state.status === "failed" ? (
        <p role="alert" className="text-xs text-warning">
          {t("shared.scanReading.failed")} {describeError(codeError(state.error_code)).message}
        </p>
      ) : null}
      {needsKey ? (
        <p className="text-xs text-gray-600">
          <Link href="/settings/scan-reading" className="underline underline-offset-2">
            {t("shared.scanReading.addKey")}
          </Link>
        </p>
      ) : null}
      {canRetry ? (
        <TextButtonUI size="sm" disabled={starting} onClick={() => void retry()}>
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          {t("shared.scanReading.retry")}
        </TextButtonUI>
      ) : null}
      {canSplit ? (
        <TextButtonUI size="sm" onClick={() => onSplit(state.status)} aria-haspopup="dialog">
          <Scissors aria-hidden="true" className="h-3.5 w-3.5" />
          {t("documents.split.action")}
        </TextButtonUI>
      ) : null}
    </div>
  );
}
