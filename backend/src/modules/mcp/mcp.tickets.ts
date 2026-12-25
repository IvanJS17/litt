// Tickets for the two-step tools of mode B (design §2.3): `prepare_*` hands the
// client's AI what it needs and a ticket; `submit_*` brings the result back
// with that ticket. A ticket is signed (HMAC-SHA256) and expires; it carries no
// session on the server, so it works for every client. It fixes WHAT was
// prepared (the playbook's rules by hash, the document version by id and
// content hash), WHO asked (user and connection) and WHERE (workspace). Nothing
// in it is a permission: `submit_*` checks access again, as a new request.
//
// The signing key is derived from the server's download-signing secret with a
// label of its own, so a ticket can never be read as a download token or the
// other way round.

import {
    signConfirmTicket,
    verifyConfirmTicket,
    type ConfirmCheck,
    type ConfirmClaims,
} from "../../lib/confirmTicket";

export const TICKET_TTL_SECONDS = 2 * 60 * 60;

export type McpTicketKind = "playbook_review" | "edit_resolution" | "document_export_list" | "matter_member" | "document_batch";

export type McpTicketClaims = ConfirmClaims<McpTicketKind>;

export function signTicket(
    claims: Omit<McpTicketClaims, "exp">,
    now = Date.now(),
    ttlSeconds = TICKET_TTL_SECONDS,
): { ticket: string; expiresAt: string } {
    return signConfirmTicket(claims, now, ttlSeconds);
}

export type TicketCheck = ConfirmCheck<McpTicketKind>;

/** The claims of a ticket that is ours, unaltered and still valid. */
export function verifyTicket(ticket: string, kind: McpTicketKind, now = Date.now()): TicketCheck {
    return verifyConfirmTicket(ticket, kind, now);
}
