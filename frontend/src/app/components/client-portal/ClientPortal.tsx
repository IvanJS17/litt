"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import type { ClientSelf } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { ClientPortalAsk } from "./ClientPortalAsk";
import { ClientPortalConnections } from "./ClientPortalConnections";
import { ClientPortalHistory } from "./ClientPortalHistory";
import { ClientPortalPiece } from "./ClientPortalPiece";
import { ClientPortalPieces } from "./ClientPortalPieces";
import { ClientPortalRequests } from "./ClientPortalRequests";
import type { OnClientAccessEnd } from "./clientSessionEnd";

/**
 * What a signed-in client sees (docs/client-accounts.md, C7-5): the greeting, a box to ask Donna, their own questions and what they
 * were told, the state of the retainer's requests (C7-5b), and the pieces Donna answers from, each readable as text, and the AI apps connected to their matter (C7-6) with a way to remove their access. Everything is the server's: this decides nothing about who may read
 * what. A piece opens in place of the rest, and «back» returns to it.
 */
export function ClientPortal({ self, busy, onSignOut, onAccessEnd }: { self: ClientSelf; busy: boolean; onSignOut: () => void; onAccessEnd: OnClientAccessEnd }) {
    const t = useTranslations("clientAccess.landing");
    const [pieceId, setPieceId] = useState<string | null>(null);
    const [asked, setAsked] = useState(0);
    const onAsked = useCallback(() => setAsked((count) => count + 1), []);

    return (
        <div className="w-full max-w-3xl space-y-4 pb-10">
            <header className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} flex flex-wrap items-start justify-between gap-3 p-5`}>
                <div className="min-w-0">
                    <h1 className="break-words font-serif text-2xl font-medium text-gray-950">{t("greeting", { name: self.name })}</h1>
                    <p className="mt-1 break-words text-sm text-gray-600">{t("firm", { firm: self.firm_name })}</p>
                </div>
                <PillButtonUI type="button" tone="white" size="normal" disabled={busy} onClick={onSignOut}>
                    {busy ? t("signingOut") : t("signOut")}
                </PillButtonUI>
            </header>
            {pieceId ? (
                <ClientPortalPiece pieceId={pieceId} onBack={() => setPieceId(null)} onAccessEnd={onAccessEnd} />
            ) : (
                <>
                    <ClientPortalAsk onAsked={onAsked} onAccessEnd={onAccessEnd} />
                    <ClientPortalHistory reloadKey={asked} onOpenPiece={setPieceId} onAccessEnd={onAccessEnd} />
                    <ClientPortalRequests onAccessEnd={onAccessEnd} />
                    <ClientPortalPieces onOpenPiece={setPieceId} onAccessEnd={onAccessEnd} />
                    <ClientPortalConnections onAccessEnd={onAccessEnd} />
                </>
            )}
        </div>
    );
}
