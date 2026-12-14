"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { PillButtonUI } from "@mike/ui";
import type { ClientPortalCitation, ClientPortalQuestion } from "@mike/contracts";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getClientQuestions } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { clientAccessEnd, type OnClientAccessEnd } from "./clientSessionEnd";

type State =
    | { status: "loading" }
    | { status: "failed" }
    | { status: "ready"; items: ClientPortalQuestion[]; nextBefore: number | null };

/**
 * The signed-in person's OWN questions (docs/client-accounts.md, C7-5), newest first, twenty at a time: what they asked and exactly what
 * they were told, with the pieces an answer rests on (each opens its text). `reloadKey` changes after a question is sent: the list is
 * read again and focus goes to the newest one, so the answer is where the person looks next.
 */
export function ClientPortalHistory({
    reloadKey,
    onOpenPiece,
    onAccessEnd,
}: {
    reloadKey: number;
    onOpenPiece: (pieceId: string) => void;
    onAccessEnd: OnClientAccessEnd;
}) {
    const t = useTranslations("clientAccess.portal.history");
    const format = useFormatter();
    const [state, setState] = useState<State>({ status: "loading" });
    const [more, setMore] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const newest = useRef<HTMLHeadingElement>(null);
    const focusNewest = useRef(false);
    const latest = useRef(0);

    useEffect(() => {
        const run = ++latest.current;
        focusNewest.current = reloadKey > 0;
        getClientQuestions().then(
            (page) => {
                if (run === latest.current) setState({ status: "ready", items: page.questions, nextBefore: page.next_before });
            },
            (error: unknown) => {
                if (run !== latest.current) return;
                const end = clientAccessEnd(error);
                if (end) return onAccessEnd(end);
                notifyError(error, { action: t("couldNotLoad") });
                setState({ status: "failed" });
            },
        );
    }, [reloadKey, attempt, onAccessEnd, t]);

    // After a question is sent, the newest one is shown at the top: focus it once it is on the page.
    useEffect(() => {
        if (state.status === "ready" && focusNewest.current) {
            focusNewest.current = false;
            newest.current?.focus();
        }
    }, [state]);

    const loadMore = useCallback(async () => {
        if (state.status !== "ready" || state.nextBefore === null || more) return;
        setMore(true);
        try {
            const page = await getClientQuestions(state.nextBefore);
            setState((current) => {
                if (current.status !== "ready") return current;
                const known = new Set(current.items.map((one) => one.id));
                return { status: "ready", items: [...current.items, ...page.questions.filter((one) => !known.has(one.id))], nextBefore: page.next_before };
            });
        } catch (error) {
            const end = clientAccessEnd(error);
            if (end) onAccessEnd(end);
            else notifyError(error, { action: t("couldNotLoadMore"), onRetry: () => void loadMore() });
        } finally {
            setMore(false);
        }
    }, [state, more, onAccessEnd, t]);

    const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
    const sourceText = (one: ClientPortalCitation) =>
        one.kind === "answer"
            ? one.approved_at
                ? t("sourceAnswer", { date: format.dateTime(new Date(one.approved_at), { dateStyle: "long" }) })
                : t("sourceAnswerUndated")
            : one.version_number === null
              ? (one.title ?? t("sourceUnnamed"))
              : t("source", { title: one.title ?? t("sourceUnnamed"), number: one.version_number });

    return (
        <section aria-labelledby="client-portal-history-title" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
            <h2 id="client-portal-history-title" className="font-serif text-xl font-medium text-gray-950">
                {t("title")}
            </h2>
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
            ) : state.items.length === 0 ? (
                <p className="text-sm text-gray-600">{t("empty")}</p>
            ) : (
                <ul className="space-y-4">
                    {state.items.map((item, index) => (
                        <li key={item.id} className="space-y-2 border-t border-gray-100 pt-3 first:border-t-0 first:pt-0" data-testid="portal-question">
                            <h3 ref={index === 0 ? newest : undefined} tabIndex={-1} className="text-xs font-medium text-gray-500 outline-none">
                                {t("youAsked")} · {when(item.at)}
                            </h3>
                            <p className="whitespace-pre-wrap break-words text-sm text-gray-900">{item.question}</p>
                            <div className="rounded-xl bg-gray-50 p-3">
                                <p className="text-xs font-medium text-gray-500">{t(`result.${item.answer.result}`)}</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-900">{item.answer.text}</p>
                                {item.answer.citations.length > 0 ? (
                                    <div className="mt-2">
                                        <p className="text-xs font-medium text-gray-500">{t("sources")}</p>
                                        <ul className="text-sm">
                                            {item.answer.citations.map((one, at) => (
                                                <li key={`${item.id}-${at}`}>
                                                    <button
                                                        type="button"
                                                        className="break-words text-left text-interactive underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                                                        onClick={() => onOpenPiece(one.piece_id)}
                                                    >
                                                        {sourceText(one)}
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                ) : null}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {state.status === "ready" && state.nextBefore !== null ? (
                <PillButtonUI type="button" tone="white" size="sm" disabled={more} onClick={() => void loadMore()}>
                    {more ? t("loadingMore") : t("loadMore")}
                </PillButtonUI>
            ) : null}
        </section>
    );
}
