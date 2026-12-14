"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { PillButtonUI } from "@mike/ui";
import type { ClientPortalRequest } from "@mike/contracts";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { getClientRequests } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { clientAccessEnd, type OnClientAccessEnd } from "./clientSessionEnd";

type State =
    | { status: "loading" }
    | { status: "failed" }
    | { status: "ready"; items: ClientPortalRequest[]; nextBefore: string | null };

/**
 * The state of the requests of the person's retainer that came in through WhatsApp or this portal (docs/client-accounts.md, C7-5b):
 * the type, the day it was received and the state, in plain text, newest first, twenty at a time. Nothing of their content: the server
 * sends nothing else, and this shows nothing else. The server decides which requests are the client's; this only lists them.
 */
export function ClientPortalRequests({ onAccessEnd }: { onAccessEnd: OnClientAccessEnd }) {
    const t = useTranslations("clientAccess.portal.requests");
    const seeds = useTranslations("requests.typeSeed");
    const format = useFormatter();
    const [state, setState] = useState<State>({ status: "loading" });
    const [more, setMore] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const loadingMore = useRef(false);

    useEffect(() => {
        const controller = new AbortController();
        getClientRequests(null, controller.signal).then(
            (page) => {
                if (!controller.signal.aborted) setState({ status: "ready", items: page.requests, nextBefore: page.next_before });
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

    const loadMore = useCallback(async () => {
        if (state.status !== "ready" || state.nextBefore === null || loadingMore.current) return;
        loadingMore.current = true;
        setMore(true);
        try {
            const page = await getClientRequests(state.nextBefore);
            setState((current) => {
                if (current.status !== "ready") return current;
                const known = new Set(current.items.map((one) => one.id));
                return { status: "ready", items: [...current.items, ...page.requests.filter((one) => !known.has(one.id))], nextBefore: page.next_before };
            });
        } catch (error) {
            const end = clientAccessEnd(error);
            if (end) onAccessEnd(end);
            else notifyError(error, { action: t("couldNotLoadMore"), onRetry: () => void loadMore() });
        } finally {
            loadingMore.current = false;
            setMore(false);
        }
    }, [state, onAccessEnd, t]);

    // A day with no hour (YYYY-MM-DD): read at noon so no time zone moves it to the day before or after.
    const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00`), { dateStyle: "long" });
    const kind = (one: ClientPortalRequest) => one.type_name ?? (one.type_seed_key ? seeds(one.type_seed_key) : t("untyped"));
    const statusText = (one: ClientPortalRequest) => {
        if (one.status === "answered" || one.status === "cancelled")
            return one.closed_on ? t(`status.${one.status}`, { date: day(one.closed_on) }) : t(`status.${one.status}Undated`);
        return t(`status.${one.status}`);
    };

    return (
        <section aria-labelledby="client-portal-requests-title" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
            <h2 id="client-portal-requests-title" className="font-serif text-xl font-medium text-gray-950">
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
            ) : state.items.length === 0 ? (
                <p className="text-sm text-gray-600">{t("empty")}</p>
            ) : (
                <ul className="divide-y divide-gray-100">
                    {state.items.map((one) => (
                        <li key={one.id} className="py-2" data-testid="portal-request">
                            <p className="break-words text-sm font-medium text-gray-900">{kind(one)}</p>
                            <p className="mt-0.5 text-xs text-gray-500">{t("received", { date: day(one.received_on) })}</p>
                            <p className="text-xs text-gray-500">{statusText(one)}</p>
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
