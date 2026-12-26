// Express router for organizations + RBAC, mounted at /orgs.
//
// Thin handlers: they read res.locals (userId/userEmail set by requireAuth),
// delegate to orgs.service.ts, and map the discriminated results onto HTTP
// status codes with {detail} bodies — mirroring modules/projects.
//
// Note what is NOT here: there is no "add a member" endpoint. Membership is
// created by accepting an invitation (POST /orgs/:orgId/invitations here,
// POST /user/invitations/:id/accept in modules/user/user.routes.ts), so an
// admin can never pull somebody into a workspace full of confidential
// material without them agreeing to it.

import { Router, type NextFunction, type Request, type Response } from "express";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import { setOrgLegalSources } from "./orgs.legalSources";
import { getOrgModelDefaults, getOrgOfferedModels, setOrgModelDefaults } from "./orgs.modelDefaults";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import {
    betaMode,
    claimPlatformInvitation,
    isPlatformAdmin,
    releasePlatformInvitation,
} from "../../lib/platformAccess";
import { sendSignupInvite } from "../../lib/inviteEmail";
import { recordAudit } from "../../lib/audit";
import { authorizedPersonalMailboxOrgIds } from "../email-intake/emailIntake.service";
import { sendOrgFailure } from "../../lib/orgFailure";
import { isPersonalOrg } from "../../lib/personalOrgs";
import { parsePaginationQuery } from "../../lib/pagination";
import { sendServiceFailure } from "../../lib/serviceResult";
import {
    listDeletedOrganizations,
    restoreOrganization,
    listMyOrgs,
    createOrg,
    getOrg,
    updateOrg,
    listMembers,
    updateMember,
    removeMember,
    getMemberHandover,
    createInvitation,
    listInvitations,
    cancelInvitation,
    resendInvitation,
    getOrgApiKeySettings,
    getOrgStorageUsage,
    getOrgFirmProfile,
    saveOrgFirmProfileBody,
    getOrgSplitClasses,
    saveOrgSplitClassesList,
    getOrgDownloadNaming,
    saveOrgDownloadNamingConvention,
    saveOrgApiKey,
    setOrgApiKeyEnabled,
    setOrgManagedAccounts,
    getOrgClientAccounts,
    setOrgClientAccounts,
    setOrgMemberDataPolicy,
    setOrgPersonalApiKeysAllowed,
    setMemberFirmKeyLimit,
    getFirmKeyUsage,
    getOrgLogo,
    saveOrgLogo,
    removeOrgLogo,
    saveOrgRouterModels,
    normalizeOrgRouterSlug,
    listDepartureArchives,
    listDepartures,
    resolveDepartureArchive,
    resolveDepartureArchives,
} from "./orgs.service";
import { normalizeApiKeyProvider } from "../../lib/providerCredentials/index";

export const orgsRouter = Router();

// A person's own organization is behind the scenes: it has no settings,
// roster, invitations, keys or logo to reach, and it is neither renamed nor
// deleted. Every route that names an organization answers for it exactly as
// it does for one that is not there.
function refusePersonalOrg(req: Request, res: Response, next: NextFunction) {
    isPersonalOrg(createServerSupabase(), String(req.params.orgId)).then(
        (personal) => {
            if (personal)
                return sendOrgFailure(res, { ok: false, kind: "not_found" });
            next();
        },
        next,
    );
}
const requireOrgAuth = [requireAuth, refusePersonalOrg];
// Every write under an organization: changing who administers or belongs to it,
// who is invited, what is recovered from archives, and its settings needs the
// second factor whenever the acting account has one. GET routes keep
// requireOrgAuth.
const requireOrgMutation = [requireAuth, refusePersonalOrg, requireMfaIfEnrolled];

// Administrative access to members' private content is not part of LiTT
// (C2, docs/UPSTREAM_SYNC_PLAN.md §3 and §4.2): organization owners and admins
// have no standing on private work, so these routes answer 405 and reach no
// RPC. can_access_org_private_content is also false in SQL (20261023_10).
function notSupported(_req: Request, res: Response) {
    // A 405 lists the methods its path allows (RFC 9110): none, on every path that answers it.
    res.set("Allow", "");
    res.status(405).json({ detail: "Not supported" });
}
orgsRouter.get("/:orgId/private-content", requireOrgAuth, notSupported);
orgsRouter.put("/:orgId/members/:userId/private-content-permission", requireOrgAuth, notSupported);
orgsRouter.post("/:orgId/private-content/:kind/:itemId/open", requireOrgAuth, notSupported);
orgsRouter.delete("/:orgId/private-content/:kind/:itemId", requireOrgAuth, notSupported);

orgsRouter.get("/deleted", requireAuth, asyncRoute(async (_req, res) => {
    const result = await listDeletedOrganizations(createServerSupabase(), res.locals.userId);
    if (!result.ok) return sendServiceFailure(res, result);
    res.json(result.data);
}));

orgsRouter.post("/:orgId/restore", requireOrgMutation, asyncRoute(async (req, res) => {
    const result = await restoreOrganization(createServerSupabase(), req.params.orgId, res.locals.userId);
    if (!result.ok) return sendServiceFailure(res, result);
    res.status(204).send();
}));

orgsRouter.get("/:orgId/archives", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await listDepartureArchives(createServerSupabase(), {
        orgId: req.params.orgId, userId: res.locals.userId,
        ...parsePaginationQuery(req.query),
    });
    if (!result.ok) return sendServiceFailure(res, result);
    res.json(result.data);
}));

// The archive grouped by departed member, for the Departed members view.
orgsRouter.get("/:orgId/departures", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await listDepartures(createServerSupabase(), {
        orgId: req.params.orgId, userId: res.locals.userId,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    res.json(result.data);
}));

// Several archived items at once: one member's whole departure, or a selection.
orgsRouter.post("/:orgId/archives/recover", requireOrgMutation, asyncRoute(async (req, res) => {
    const result = await resolveDepartureArchives(createServerSupabase(), {
        orgId: req.params.orgId, userId: res.locals.userId,
        archiveIds: req.body?.archive_ids, successorId: req.body?.assign_to, delete: false,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    res.json(result.data);
}));

orgsRouter.post("/:orgId/archives/delete", requireOrgMutation, asyncRoute(async (req, res) => {
    const result = await resolveDepartureArchives(createServerSupabase(), {
        orgId: req.params.orgId, userId: res.locals.userId,
        archiveIds: req.body?.archive_ids, delete: true,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    res.json(result.data);
}));

orgsRouter.post("/:orgId/archives/:archiveId/recover", requireOrgMutation, asyncRoute(async (req, res) => {
    const result = await resolveDepartureArchive(createServerSupabase(), {
        orgId: req.params.orgId, archiveId: req.params.archiveId,
        userId: res.locals.userId, successorId: req.body?.assign_to, delete: false,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    res.status(204).send();
}));

orgsRouter.delete("/:orgId/archives/:archiveId", requireOrgMutation, asyncRoute(async (req, res) => {
    const result = await resolveDepartureArchive(createServerSupabase(), {
        orgId: req.params.orgId, archiveId: req.params.archiveId,
        userId: res.locals.userId, delete: true,
    });
    if (!result.ok) return sendServiceFailure(res, result);
    res.status(204).send();
}));

// GET /orgs — orgs the caller belongs to (with their role + member count).
orgsRouter.get("/", requireAuth, asyncRoute(async (_req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await listMyOrgs(db, userId);
    if (!result.ok) return sendOrgFailure(res, result);
    // Whether the firm settings page may ask for the caller's personal mailbox
    // (same rule as `stillAuthorized`), so a member who was not allowed one
    // does not trigger a 403 on every visit.
    const orgs = result.orgs as { id: string }[];
    const authorized = await authorizedPersonalMailboxOrgIds(db, orgs.map((org) => org.id), userId);
    res.json(orgs.map((org) => ({ ...org, personal_mailbox_authorized: authorized.has(org.id) })));
}));

// POST /orgs — create an org; the caller becomes its first admin.
orgsRouter.post("/", requireAuth, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    // Beta: only a platform admin, or the holder of a platform invitation,
    // which serves for this one organization.
    let invitationId: string | null = null;
    if (betaMode() && !isPlatformAdmin(res.locals.userEmail)) {
        invitationId = await claimPlatformInvitation(db, res.locals.userEmail);
        if (!invitationId)
            return res.status(403).json({
                code: "org_creation_restricted",
                detail: "Creating an organization needs an invitation.",
            });
    }
    const result = await createOrg(db, { userId, userEmail: res.locals.userEmail, name: req.body?.name });
    if (!result.ok) {
        if (invitationId) await releasePlatformInvitation(db, invitationId);
        return sendOrgFailure(res, result);
    }
    if (invitationId)
        await recordAudit(db, {
            userId, action: "platform.invitation_used", surface: "platform",
            orgId: String(result.org.id), detail: { invitation_id: invitationId, org_id: result.org.id },
        });
    res.status(201).json(result.org);
}));

// GET /orgs/:orgId — org detail (any member).
orgsRouter.get("/:orgId", requireOrgAuth, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await getOrg(db, { userId, orgId: req.params.orgId });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.org);
}));

// PATCH /orgs/:orgId — rename the org (admin only).
orgsRouter.patch("/:orgId", requireOrgMutation, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await updateOrg(db, {
        userId,
        userEmail: res.locals.userEmail as string | undefined,
        orgId: req.params.orgId,
        name: req.body?.name,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.org);
}));

// GET /orgs/:orgId/logo — the organization's logo, as a data URL (any
// member). 404 when it has none.
orgsRouter.get("/:orgId/logo", requireOrgAuth, asyncRoute(async (req, res) => {
    const db = createServerSupabase();
    const result = await getOrgLogo(db, {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.logo);
}));

// PUT /orgs/:orgId/logo — set or replace the logo (owner or admin). The body
// carries the image as a PNG, JPEG or WebP data URL.
orgsRouter.put("/:orgId/logo", requireOrgMutation, asyncRoute(async (req, res) => {
    const db = createServerSupabase();
    const result = await saveOrgLogo(db, {
        actorId: res.locals.userId as string,
        actorEmail: res.locals.userEmail as string | undefined,
        orgId: req.params.orgId,
        dataUrl: req.body?.data_url,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json({ logo_updated_at: result.logo_updated_at });
}));

// DELETE /orgs/:orgId/logo — remove the logo (owner or admin).
orgsRouter.delete("/:orgId/logo", requireOrgMutation, asyncRoute(async (req, res) => {
    const db = createServerSupabase();
    const result = await removeOrgLogo(db, {
        actorId: res.locals.userId as string,
        actorEmail: res.locals.userEmail as string | undefined,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json({ logo_updated_at: result.logo_updated_at });
}));

// DELETE /orgs/:orgId/data/:kind, DELETE /orgs/:orgId — NOT SUPPORTED in
// LiTT until the retention decision (TD-008): both destroy content and
// evidence across the organization, private matters included, which no
// owner can see (C2, C3, C5). They answer 405 before any mutation.
orgsRouter.delete("/:orgId/data/:kind", requireOrgAuth, notSupported);
orgsRouter.delete("/:orgId", requireOrgAuth, notSupported);

// GET /orgs/:orgId/resources — NOT SUPPORTED in LiTT (C5) until listing
// filters by matter membership and a Reviewer verdict accepts that filter;
// enabled earlier it would list other teams' private matters.
orgsRouter.get("/:orgId/resources", requireOrgAuth, notSupported);

// GET /orgs/:orgId/members — the accepted roster (any member).
orgsRouter.get("/:orgId/members", requireOrgAuth, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await listMembers(db, { userId, orgId: req.params.orgId });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.members);
}));

// PATCH /orgs/:orgId/members/:userId — change a member's role (admin only).
orgsRouter.patch("/:orgId/members/:userId", requireOrgMutation, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await updateMember(db, {
        actorId: userId,
        actorEmail: res.locals.userEmail as string | undefined,
        orgId: req.params.orgId,
        targetUserId: req.params.userId,
        role: req.body?.role,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.member);
}));

// DELETE /orgs/:orgId/members/:userId — remove a member (admin, or self).
orgsRouter.delete("/:orgId/members/:userId", requireOrgMutation, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await removeMember(db, {
        actorId: userId,
        actorEmail: res.locals.userEmail as string | undefined,
        orgId: req.params.orgId,
        targetUserId: req.params.userId,
        // In the query string: not every proxy forwards a DELETE's body.
        assignTo: req.query.assign_to ?? req.body?.assign_to,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.status(204).send();
}));

// GET /orgs/:orgId/members/:userId/handover — what removing this member (or
// leaving, for the caller's own id) would hand over and delete. Asked before
// the removal, by the dialog that names a successor.
orgsRouter.get("/:orgId/members/:userId/handover", requireOrgAuth, asyncRoute(async (req, res) => {
    const db = createServerSupabase();
    const result = await getMemberHandover(db, {
        actorId: res.locals.userId as string,
        orgId: req.params.orgId,
        targetUserId: req.params.userId,
        departingUserIds: req.query.departing_user_ids === undefined
            ? undefined
            : typeof req.query.departing_user_ids === "string"
              ? req.query.departing_user_ids.split(",")
              : req.query.departing_user_ids,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.handover);
}));

// ---------------------------------------------------------------------------
// Invitations (admin side)
// ---------------------------------------------------------------------------

// POST /orgs/:orgId/invitations — invite an email at a role (admin only).
orgsRouter.post("/:orgId/invitations", requireOrgMutation, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const db = createServerSupabase();
    const result = await createInvitation(db, {
        actorId: userId,
        actorEmail: userEmail,
        orgId: req.params.orgId,
        email: req.body?.email,
        role: req.body?.role,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    const email_sent = await sendSignupInvite(db, String(result.invitation.email), {
        createdByOrgId: req.params.orgId,
    });
    res.status(201).json({ ...result.invitation, email_sent });
}));

// GET /orgs/:orgId/invitations — pending/recent invitations (admin only).
orgsRouter.get("/:orgId/invitations", requireOrgAuth, asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const db = createServerSupabase();
    const result = await listInvitations(db, {
        userId,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.invitations);
}));

// DELETE /orgs/:orgId/invitations/:invitationId — cancel (admin only).
orgsRouter.delete(
    "/:orgId/invitations/:invitationId",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const userId = res.locals.userId as string;
        const userEmail = res.locals.userEmail as string | undefined;
        const db = createServerSupabase();
        const result = await cancelInvitation(db, {
            actorId: userId,
            actorEmail: userEmail,
            orgId: req.params.orgId,
            invitationId: req.params.invitationId,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.status(204).send();
    }),
);

// POST /orgs/:orgId/invitations/:invitationId/resend — refresh expiry and ask
// the identity service to mail the invitation link again (email_sent says
// whether it did; an address with an account sees the invitation in-app).
orgsRouter.post(
    "/:orgId/invitations/:invitationId/resend",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const userId = res.locals.userId as string;
        const userEmail = res.locals.userEmail as string | undefined;
        const db = createServerSupabase();
        const result = await resendInvitation(db, {
            actorId: userId,
            actorEmail: userEmail,
            orgId: req.params.orgId,
            invitationId: req.params.invitationId,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        const email_sent = await sendSignupInvite(db, String(result.invitation.email), {
            createdByOrgId: req.params.orgId,
        });
        res.json({ ...result.invitation, email_sent });
    }),
);

// ---------------------------------------------------------------------------
// Provider keys and the personal-key setting
// ---------------------------------------------------------------------------
//
// Writes carry requireMfaIfEnrolled, as the personal key routes do: saving a
// key decides where the organization's work is sent.

// GET /orgs/:orgId/api-keys — which providers are set up (any member).
// Reports configuration only; a saved key is never sent back.
orgsRouter.get("/:orgId/api-keys", requireOrgAuth, asyncRoute(async (req, res) => {
    const db = createServerSupabase();
    const result = await getOrgApiKeySettings(db, {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.settings);
}));

// GET /orgs/:orgId/storage — what the firm's space uses and its limit (owners
// and admins only).
orgsRouter.get("/:orgId/storage", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await getOrgStorageUsage(createServerSupabase(), {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.json(result.usage);
}));

// GET /orgs/:orgId/profile — the firm's profile (any member); `profile` is null
// until an owner or admin saves one.
orgsRouter.get("/:orgId/profile", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await getOrgFirmProfile(createServerSupabase(), {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(result.settings);
}));

// PUT /orgs/:orgId/profile — body { profile: {...} } replaces it, { profile: null }
// clears it (owner or admin, with MFA when enrolled, like the other firm settings).
orgsRouter.put(
    "/:orgId/profile",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const result = await saveOrgFirmProfileBody(createServerSupabase(), {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            body: req.body,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result.settings);
    }),
);

// GET /orgs/:orgId/split-classes — the firm's list of document types for
// splitting a case file (any member); `custom` is false until an admin saves one.
orgsRouter.get("/:orgId/split-classes", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await getOrgSplitClasses(createServerSupabase(), {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(result.settings);
}));

// PUT /orgs/:orgId/split-classes — body { classes: [...] } saves the list,
// { classes: null } restores the built-in one (owner or admin, like the firm's keys).
orgsRouter.put(
    "/:orgId/split-classes",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const result = await saveOrgSplitClassesList(createServerSupabase(), {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            body: req.body,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result.settings);
    }),
);

// GET /orgs/:orgId/download-naming — the firm's file name convention (any
// member); `custom` is false until an admin saves one.
orgsRouter.get("/:orgId/download-naming", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await getOrgDownloadNaming(createServerSupabase(), {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(result.settings);
}));

// PUT /orgs/:orgId/download-naming — body { naming: {...} } saves it,
// { naming: null } restores the included one (owner or admin).
orgsRouter.put(
    "/:orgId/download-naming",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const result = await saveOrgDownloadNamingConvention(createServerSupabase(), {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            body: req.body,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result.settings);
    }),
);

// PUT /orgs/:orgId/member-data-policy — whether members may export, and
// bulk-delete, their own work in the organization (owners only).
orgsRouter.put(
    "/:orgId/member-data-policy",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await setOrgMemberDataPolicy(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            allowExports: req.body?.allow_member_exports,
            allowDeletes: req.body?.allow_member_deletes,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.policy);
    }),
);

// PUT /orgs/:orgId/legal-sources — whether the firm's workspace uses legal
// sources such as ContextLex MX (owner or admin; off until turned on).
orgsRouter.put(
    "/:orgId/legal-sources",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await setOrgLegalSources(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            enabled: req.body?.legal_sources_enabled,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// GET /orgs/:orgId/model-defaults — the firm's models for titles, tabular
// reviews and memory, and its web search (any member, who is told whether they
// may change them), plus the tabular model that applies to the caller here.
orgsRouter.get(
    "/:orgId/model-defaults",
    requireOrgAuth,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await getOrgModelDefaults(db, {
            actorId: res.locals.userId as string,
            orgId: req.params.orgId,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// GET /orgs/:orgId/model-defaults/offered — { models: [...] } the models the
// firm offers: the list its picker shows and a default is checked against
// (owner or admin), and `donna_models`, those that run on a key the firm saved.
orgsRouter.get(
    "/:orgId/model-defaults/offered",
    requireOrgAuth,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await getOrgOfferedModels(db, {
            actorId: res.locals.userId as string,
            orgId: req.params.orgId,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json({ models: result.models, donna_models: result.donna_models });
    }),
);

// PUT /orgs/:orgId/model-defaults — { title_model?, tabular_model?,
// memory_curator_model?, donna_model? (a model or null), web_search?:
// { enabled?, backend? } } (owner or admin; only what is sent changes).
orgsRouter.put(
    "/:orgId/model-defaults",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await setOrgModelDefaults(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            body: req.body,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// GET /orgs/:orgId/client-accounts — the firm's switch «Cuentas de cliente»
// (docs/client-accounts.md; owner or admin). OFF until someone turns it on.
orgsRouter.get("/:orgId/client-accounts", requireOrgAuth, asyncRoute(async (req, res) => {
    const result = await getOrgClientAccounts(createServerSupabase(), {
        userId: res.locals.userId as string,
        orgId: req.params.orgId,
    });
    if (!result.ok) return sendOrgFailure(res, result);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(result.settings);
}));

// PUT /orgs/:orgId/client-accounts — { client_accounts: boolean }: it decides whether
// a client's account can be reached at all, so it asks for the second factor when the
// acting account has one (owner or admin). Each change is an insert-only record.
orgsRouter.put(
    "/:orgId/client-accounts",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const result = await setOrgClientAccounts(createServerSupabase(), {
            actorId: res.locals.userId as string,
            orgId: req.params.orgId,
            enabled: req.body?.client_accounts,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.setHeader("Cache-Control", "private, no-store");
        res.json(result.settings);
    }),
);

// PUT /orgs/:orgId/managed-accounts — whether the accounts this firm invited
// and created have no personal space (owner or admin, like the key policy).
orgsRouter.put(
    "/:orgId/managed-accounts",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await setOrgManagedAccounts(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            enabled: req.body?.managed_accounts,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// PUT /orgs/:orgId/api-keys/policy — { capability: ai | web_search | scan,
// allowed } whether members' own keys of that kind may be used for a provider
// the organization has no key for (owner or admin).
// Declared before /:provider so "policy" is never read as a provider name.
orgsRouter.put(
    "/:orgId/api-keys/policy",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await setOrgPersonalApiKeysAllowed(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            capability: req.body?.capability,
            allowed: req.body?.allowed,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// PUT /orgs/:orgId/members/:userId/firm-key-limit — { monthly_limit: whole
// number 0..1,000,000 | null } a member's monthly limit on jobs run with the
// firm's key (owner or admin; null clears it).
orgsRouter.put(
    "/:orgId/members/:userId/firm-key-limit",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await setMemberFirmKeyLimit(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            targetUserId: req.params.userId,
            limit: req.body?.monthly_limit,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.member);
    }),
);

// GET /orgs/:orgId/firm-key-usage — each member's limit and the month's jobs
// run with the firm's key (owner or admin).
orgsRouter.get(
    "/:orgId/firm-key-usage",
    requireOrgAuth,
    asyncRoute(async (req, res) => {
        const db = createServerSupabase();
        const result = await getFirmKeyUsage(db, {
            actorId: res.locals.userId as string,
            orgId: req.params.orgId,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.usage);
    }),
);

// PUT /orgs/:orgId/api-keys/:provider/models — the models the organization's
// key for a "model list" provider may run (owner or admin). The whole list
// is replaced; an empty one removes them all.
orgsRouter.put(
    "/:orgId/api-keys/:provider/models",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const provider = normalizeOrgRouterSlug(req.params.provider);
        if (!provider)
            return void res.status(400).json({
                detail: "This provider does not keep a model list.",
            });
        const db = createServerSupabase();
        const result = await saveOrgRouterModels(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            provider,
            modelIds: req.body?.model_ids,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// PUT /orgs/:orgId/api-keys/:provider — save, replace or (with no key and
// no settings) remove the organization's key (owner or admin).
orgsRouter.put(
    "/:orgId/api-keys/:provider",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const provider = normalizeApiKeyProvider(req.params.provider);
        if (!provider)
            return void res.status(400).json({ detail: "Unsupported provider" });
        const db = createServerSupabase();
        const result = await saveOrgApiKey(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            provider,
            apiKey:
                typeof req.body?.api_key === "string" ? req.body.api_key : null,
            settings:
                req.body && typeof req.body === "object"
                    ? (req.body as { settings?: unknown }).settings
                    : undefined,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

// PATCH /orgs/:orgId/api-keys/:provider — keep the key, turn the provider
// off or on for the organization (owner or admin).
orgsRouter.patch(
    "/:orgId/api-keys/:provider",
    requireOrgMutation,
    asyncRoute(async (req, res) => {
        const provider = normalizeApiKeyProvider(req.params.provider);
        if (!provider || typeof req.body?.enabled !== "boolean")
            return void res.status(400).json({
                detail: "A supported provider and boolean enabled value are required.",
            });
        const db = createServerSupabase();
        const result = await setOrgApiKeyEnabled(db, {
            actorId: res.locals.userId as string,
            actorEmail: res.locals.userEmail as string | undefined,
            orgId: req.params.orgId,
            provider,
            enabled: req.body.enabled,
        });
        if (!result.ok) return sendOrgFailure(res, result);
        res.json(result.settings);
    }),
);

orgsRouter.use(routerErrorHandler("[orgs]"));
