// A short-lived, signed confirmation for a two-step action inside a chat: the
// first call changes nothing and hands back what would happen with a ticket;
// the second brings the ticket and applies exactly that. The ticket fixes WHO
// asked (user and connection or conversation), WHERE (workspace) and WHAT was
// shown (ids and hashes, by kind). It carries no session on the server and is
// no permission: the second call checks access again, as a new request.
//
// Used by the connected-apps tickets (`modules/mcp/mcp.tickets.ts`) and by the
// assistant's own tools; the signing key is derived from the server's
// download-signing secret with a label of its own, so a ticket can never be read
// as a download token or the other way round.

import { createHmac, timingSafeEqual } from "node:crypto";

export type ConfirmClaims<K extends string = string> = {
    kind: K;
    /** user id */
    u: string;
    /** grant id (connected app) or conversation id (assistant) */
    g: string;
    /** workspace */
    w: string;
    /** what was shown, by id/hash; the shape depends on the kind */
    d: Record<string, string>;
    /** expiry, seconds since the epoch */
    exp: number;
};

function key(): Buffer {
    const secret = process.env.DOWNLOAD_SIGNING_SECRET;
    if (!secret) throw new Error("DOWNLOAD_SIGNING_SECRET must be set to sign MCP tickets.");
    return createHmac("sha256", secret).update("litt-mcp-ticket-v1").digest();
}

const sign = (body: string): string => createHmac("sha256", key()).update(body).digest("base64url");

export function signConfirmTicket<K extends string>(
    claims: Omit<ConfirmClaims<K>, "exp">,
    now: number,
    ttlSeconds: number,
): { ticket: string; expiresAt: string } {
    const exp = Math.floor(now / 1000) + ttlSeconds;
    const body = Buffer.from(JSON.stringify({ ...claims, exp }), "utf8").toString("base64url");
    return { ticket: `${body}.${sign(body)}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export type ConfirmCheck<K extends string = string> =
    | { ok: true; claims: ConfirmClaims<K> }
    | { ok: false; reason: "invalid" | "expired" };

/** The claims of a ticket that is ours, unaltered, of this kind and still valid. */
export function verifyConfirmTicket<K extends string>(ticket: string, kind: K, now: number): ConfirmCheck<K> {
    const parts = ticket.split(".");
    if (parts.length !== 2) return { ok: false, reason: "invalid" };
    const [body, signature] = parts;
    const expected = Buffer.from(sign(body));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "invalid" };
    let claims: ConfirmClaims<K>;
    try {
        claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ConfirmClaims<K>;
    } catch {
        return { ok: false, reason: "invalid" };
    }
    if (claims.kind !== kind || typeof claims.exp !== "number" || typeof claims.u !== "string")
        return { ok: false, reason: "invalid" };
    if (claims.exp * 1000 <= now) return { ok: false, reason: "expired" };
    return { ok: true, claims };
}
