// The confirmation of an organize plan, shared by the assistant's tools and the
// connected-apps tools: the proposal hands back a ticket bound to the person,
// the connection (or conversation), the matter and the plan (by hash) with the
// tree it was shown on (by hash); the apply brings the ticket back with the
// same operations. A ticket made for someone or something else, or one that ran
// out, is refused and nothing is written.

import { signConfirmTicket, verifyConfirmTicket } from "./confirmTicket";

const KIND = "organize_plan";
/** A plan is confirmed within this long after it was shown. */
export const ORGANIZE_CONFIRM_TTL_SECONDS = 10 * 60;

export type OrganizeConfirmWho = {
    userId: string;
    /** The connection's grant id, or the conversation's id. */
    connection: string;
    workspace: string;
    matterId: string;
};

export function signOrganizeConfirm(who: OrganizeConfirmWho, plan: { planHash: string; treeHash: string }, now = Date.now()) {
    return signConfirmTicket(
        { kind: KIND, u: who.userId, g: who.connection, w: who.workspace, d: { proj: who.matterId, plan: plan.planHash, tree: plan.treeHash } },
        now,
        ORGANIZE_CONFIRM_TTL_SECONDS,
    );
}

export type OrganizeConfirmCheck =
    | { ok: true; planHash: string; treeHash: string }
    | { ok: false; code: "confirmation_expired" | "confirmation_invalid"; detail: string };

export function checkOrganizeConfirm(ticket: string, who: OrganizeConfirmWho, now = Date.now()): OrganizeConfirmCheck {
    const checked = verifyConfirmTicket(ticket, KIND, now);
    if (!checked.ok)
        return checked.reason === "expired"
            ? { ok: false, code: "confirmation_expired", detail: "The confirmation expired. Nothing was changed." }
            : { ok: false, code: "confirmation_invalid", detail: "That confirmation is not valid. Nothing was changed." };
    const c = checked.claims;
    const bound = c.u === who.userId && c.g === who.connection && c.w === who.workspace && c.d.proj === who.matterId;
    if (!bound || typeof c.d.plan !== "string" || typeof c.d.tree !== "string")
        return { ok: false, code: "confirmation_invalid", detail: "That confirmation was not given for this matter and person. Nothing was changed." };
    return { ok: true, planHash: c.d.plan, treeHash: c.d.tree };
}
