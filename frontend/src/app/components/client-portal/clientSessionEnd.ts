import { MikeApiError } from "@/app/lib/mikeApi";

/**
 * What a portal call that fails because the client's own access changed means for the page (docs/client-accounts.md): no session (or one
 * the server ended: the person was removed, the firm turned the portal off) sends the person to sign in; the client terms moving asks
 * them to accept the new version first. The page decides what each looks like; the parts only tell the page.
 */
export type ClientAccessEnd = { kind: "signed_out" } | { kind: "terms"; version: string };

export function clientAccessEnd(error: unknown): ClientAccessEnd | null {
    if (!(error instanceof MikeApiError)) return null;
    if (error.status === 401) return { kind: "signed_out" };
    if (error.code === "client_terms_acceptance_required") {
        const version = error.params?.terms_version;
        return { kind: "terms", version: typeof version === "string" ? version : "" };
    }
    return null;
}

/** Whether the failure was handled by the page (the person is leaving), so the part shows nothing of its own. */
export type OnClientAccessEnd = (end: ClientAccessEnd) => void;
