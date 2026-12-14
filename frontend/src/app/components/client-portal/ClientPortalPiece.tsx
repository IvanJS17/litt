"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft, Loader2 } from "lucide-react";
import { PillButtonUI } from "@mike/ui";
import type { ClientPortalPieceText } from "@mike/contracts";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { MikeApiError, getClientPieceText } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { clientAccessEnd, type OnClientAccessEnd } from "./clientSessionEnd";

type State = { status: "loading" } | { status: "failed" } | { status: "gone" } | { status: "ready"; piece: ClientPortalPieceText };

/**
 * The TEXT of one piece (docs/client-accounts.md, C7-5): the same text Donna reads, as plain text. There is no download and no file.
 * A piece that does not count any more (the firm unmarked it, replaced the file or took it away) is «no longer available», the same
 * whether it never existed or was just removed.
 */
export function ClientPortalPiece({ pieceId, onBack, onAccessEnd }: { pieceId: string; onBack: () => void; onAccessEnd: OnClientAccessEnd }) {
    const t = useTranslations("clientAccess.portal.piece");
    const format = useFormatter();
    const [state, setState] = useState<State>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);
    const heading = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        const controller = new AbortController();
        getClientPieceText(pieceId, controller.signal).then(
            (piece) => {
                if (!controller.signal.aborted) setState({ status: "ready", piece });
            },
            (error: unknown) => {
                if (controller.signal.aborted) return;
                const end = clientAccessEnd(error);
                if (end) return onAccessEnd(end);
                if (error instanceof MikeApiError && error.status === 404) return setState({ status: "gone" });
                notifyError(error, { action: t("couldNotLoad") });
                setState({ status: "failed" });
            },
        );
        return () => controller.abort();
    }, [pieceId, attempt, onAccessEnd, t]);

    useEffect(() => {
        if (state.status !== "loading") heading.current?.focus();
    }, [state.status]);

    const back = (
        <PillButtonUI type="button" tone="white" size="sm" onClick={onBack}>
            <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
            {t("back")}
        </PillButtonUI>
    );

    return (
        <section aria-labelledby="client-portal-piece-title" aria-busy={state.status === "loading"} className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
            {back}
            {state.status === "loading" ? (
                <div role="status" className="flex items-center gap-2 text-sm text-gray-600">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t("loading")}
                </div>
            ) : state.status === "failed" ? (
                <div role="alert" className="space-y-2">
                    <h2 id="client-portal-piece-title" ref={heading} tabIndex={-1} className="font-serif text-xl font-medium text-gray-950 outline-none">
                        {t("couldNotLoad")}
                    </h2>
                    <PillButtonUI type="button" tone="white" size="sm" onClick={() => { setState({ status: "loading" }); setAttempt((count) => count + 1); }}>
                        {t("retry")}
                    </PillButtonUI>
                </div>
            ) : state.status === "gone" ? (
                <h2 id="client-portal-piece-title" ref={heading} tabIndex={-1} role="status" className="font-serif text-xl font-medium text-gray-950 outline-none">
                    {t("notAvailable")}
                </h2>
            ) : (
                <>
                    <h2 id="client-portal-piece-title" ref={heading} tabIndex={-1} className="break-words font-serif text-xl font-medium text-gray-950 outline-none">
                        {state.piece.title ?? t("untitled")}
                    </h2>
                    <p className="text-xs text-gray-500">
                        {state.piece.kind === "answer" || state.piece.version_number === null
                            ? t("metaAnswer", { date: format.dateTime(new Date(state.piece.marked_at), { dateStyle: "long" }) })
                            : t("meta", { number: state.piece.version_number, date: format.dateTime(new Date(state.piece.marked_at), { dateStyle: "long" }) })}
                    </p>
                    <p className="text-sm text-gray-600">{t("textOnly")}</p>
                    <div className="whitespace-pre-wrap break-words rounded-xl bg-gray-50 p-4 text-sm leading-relaxed text-gray-900" data-testid="portal-piece-text">
                        {state.piece.text}
                    </div>
                </>
            )}
        </section>
    );
}
