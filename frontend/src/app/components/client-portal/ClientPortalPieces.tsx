"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { PillButtonUI } from "@mike/ui";
import type { ClientPortalPiece } from "@mike/contracts";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getClientPieces } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { clientAccessEnd, type OnClientAccessEnd } from "./clientSessionEnd";

type State = { status: "loading" } | { status: "failed" } | { status: "ready"; pieces: ClientPortalPiece[] };

/**
 * The pieces Donna answers from (docs/client-accounts.md, C7-5): the ones the firm marked for this client that count today, with the marked
 * version and the date of the mark. A piece opens as text, never as a file. The server decides which pieces count; this only lists them.
 */
export function ClientPortalPieces({ onOpenPiece, onAccessEnd }: { onOpenPiece: (pieceId: string) => void; onAccessEnd: OnClientAccessEnd }) {
    const t = useTranslations("clientAccess.portal.pieces");
    const format = useFormatter();
    const [state, setState] = useState<State>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        getClientPieces(controller.signal).then(
            (value) => {
                if (!controller.signal.aborted) setState({ status: "ready", pieces: value.pieces });
            },
            (error: unknown) => {
                if (controller.signal.aborted) return;
                const end = clientAccessEnd(error);
                if (end) return onAccessEnd(end);
                notifyError(error, { action: t("couldNotLoad") });
                setState({ status: "failed" });
            },
        );
        return () => controller.abort();
    }, [attempt, onAccessEnd, t]);

    const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "long" });

    return (
        <section aria-labelledby="client-portal-pieces-title" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
            <h2 id="client-portal-pieces-title" className="font-serif text-xl font-medium text-gray-950">
                {t("title")}
            </h2>
            <p className="text-sm text-gray-600">{t("subtitle")}</p>
            {state.status === "loading" ? (
                <div role="status" className="flex items-center gap-2 text-sm text-gray-600">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t("loading")}
                </div>
            ) : state.status === "failed" ? (
                <div role="alert" className="space-y-2">
                    <p className="text-sm text-gray-900">{t("couldNotLoad")}</p>
                    <PillButtonUI type="button" tone="white" size="sm" onClick={() => { setState({ status: "loading" }); setAttempt((count) => count + 1); }}>
                        {t("retry")}
                    </PillButtonUI>
                </div>
            ) : state.pieces.length === 0 ? (
                <p className="text-sm text-gray-600">{t("empty")}</p>
            ) : (
                <ul className="divide-y divide-gray-100">
                    {state.pieces.map((piece) => (
                        <li key={piece.piece_id} className="py-2">
                            <button
                                type="button"
                                aria-label={`${t("open")}: ${piece.title ?? t("untitled")}`}
                                className="block w-full break-words text-left text-sm text-interactive underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                                onClick={() => onOpenPiece(piece.piece_id)}
                            >
                                {piece.title ?? t("untitled")}
                            </button>
                            <p className="mt-0.5 text-xs text-gray-500">
                                {piece.kind === "answer" || piece.version_number === null
                                    ? t("metaAnswer", { date: day(piece.marked_at) })
                                    : t("meta", { number: piece.version_number, date: day(piece.marked_at) })}
                            </p>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
