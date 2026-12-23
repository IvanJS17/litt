import { mapWithConcurrency } from "./concurrency";
import { isMalformedUuidError } from "./malformedUuid";
import type { Db } from "./supabase";
import { chunkArray } from "./arrays";

/**
 * Project / document access helpers.
 *
 * Sharing makes the previous "scope by user_id" pattern incorrect — a doc
 * can belong to user A's project that A has shared with B's email, and B
 * must still be able to read/edit it. These helpers centralize the
 * exclusive organization-or-direct scope check so every route uses the same
 * logic instead of re-implementing the join.
 *
 * The creator is Owner. For personal content, access otherwise comes from one
 * role-aware direct grant. Projects and skills may instead belong to an
 * organization, where they are PRIVATE BY DEFAULT: reachable by the creator,
 * and by the members they have been shared with
 * (a per-resource override of Owner, Editor, Viewer — or Deny, which walls a
 * member off). Making one public gives every member Editor. Sharing never
 * reaches outside the organization. A chat or review in a project inherits
 * the project's access. One started on its own in an organization's
 * workspace belongs to that organization and is private to its author
 * (`ensureSharedRowAccess`).
 *
 * `resolveOrgContentRole` below is that rule; public.project_access_role and
 * public.skill_access_role in schema.sql are its SQL twins.
 *
 * Personal content is still `org_id IS NULL`: each account has a personal
 * organization of its own (lib/personalOrgs.ts), but no work has moved into
 * it. Content without an org is reachable through branches 1 and 2 only.
 */

import {
    getContentGrantRole,
    type ContentGrantKind,
} from "./contentAccess";
import { isPersonalOrg, teamOrgIdOf } from "./personalOrgs";
import {
    assertPersonalWorkspaceAllowed,
    PersonalWorkspaceDisabledError,
} from "./managedAccounts";
import {
    can,
    isProjectRole,
    type ProjectRole,
} from "./permissions";
import {
    getOrgAccessOverrideRole,
    isOrgAccessOverrideRole,
    type OrgAccessOverrideRole,
    type OrgResourceKind,
} from "./orgAccessOverrides";

export {
    can,
    isProjectRole,
    type ProjectRole,
} from "./permissions";

/**
 * Organizations have three roles, strongest first. Owners are accountable for
 * the organization: they alone delete it and appoint or remove admins and
 * other owners. Admins run it day to day (members, invitations, settings).
 * Members collaborate. Owners manage public and ownerless projects/skills.
 * In LiTT there is no administrative path into a member's private item, and a
 * private matter is reachable only by its team (C2,
 * docs/UPSTREAM_SYNC_PLAN.md §3).
 */
export type OrgRole = "owner" | "admin" | "member";

export const ORG_ROLES: OrgRole[] = ["owner", "admin", "member"];

const ORG_ROLE_RANK: Record<OrgRole, number> = {
    member: 0,
    admin: 1,
    owner: 2,
};

export function isOrgRole(value: unknown): value is OrgRole {
    return typeof value === "string" && (ORG_ROLES as string[]).includes(value);
}

/** Only an org owner may delete the org or decide who administers it. */
export function isOrgOwner(role: OrgRole | null | undefined): boolean {
    return role === "owner";
}

/**
 * Whether the role may administer an org (members, invitations, settings).
 * An owner can do everything an admin can.
 */
export function isOrgAdmin(role: OrgRole | null | undefined): boolean {
    return role === "owner" || role === "admin";
}

/** The stronger of two organization roles. */
export function strongerOrgRole(a: OrgRole, b: OrgRole): OrgRole {
    return ORG_ROLE_RANK[a] >= ORG_ROLE_RANK[b] ? a : b;
}

/**
 * Whether `actor` may give somebody `role`, or act on somebody who holds it:
 * invite at it, change it, remove its holder.
 *
 * Owners are peers and may act at every level, their own included. Everyone
 * else acts only strictly below themselves, which is what stops an admin
 * from appointing a second admin, promoting themselves or removing an owner.
 */
export function canManageOrgRole(
    actor: OrgRole | null | undefined,
    role: OrgRole,
): boolean {
    if (!actor) return false;
    if (actor === "owner") return true;
    return ORG_ROLE_RANK[actor] > ORG_ROLE_RANK[role];
}

/** Who may open an organization's project or skill without being named. */
export type ContentVisibility = "private" | "organization";

export function isContentVisibility(value: unknown): value is ContentVisibility {
    return value === "private" || value === "organization";
}

/**
 * Read a `visibility` an API caller sent for a project or skill.
 *
 * Absent means "leave it as it is" (private, for a new item). Public is only
 * meaningful inside an organization: a personal item is shared by naming
 * people, and has no "everyone" to be opened to.
 */
export function parseContentVisibility(
    value: unknown,
    orgId: string | null | undefined,
):
    | { ok: true; visibility: ContentVisibility | undefined }
    | { ok: false; detail: string } {
    if (value === undefined || value === null)
        return { ok: true, visibility: undefined };
    if (!isContentVisibility(value))
        return {
            ok: false,
            detail: "visibility must be 'private' or 'organization'",
        };
    if (value === "organization" && !orgId)
        return {
            ok: false,
            detail: "Only an organization's item can be shared with the whole organization.",
        };
    return { ok: true, visibility: value };
}

/**
 * The caller's role on an organization's project or skill, or null for no
 * access. The caller is already known to be a CURRENT member of that
 * organization; a non-member never reaches this.
 *
 *   1. the creator                                   -> owner
 *   2. an organization owner, when the item is
 *      public or has no Owner left                    -> owner
 *   3. a member it was shared with                   -> the role they were given
 *      (`deny` walls a member off, a public item included)
 *   4. everyone, when it is public                   -> editor
 *
 * An organization owner has no standing on a member's private item: private
 * is private. They take one over only when it is `ownerless` — its creator
 * has left the organization and nobody else was made an Owner — so the firm
 * never loses a matter and a departure never waits on a hand-over. The
 * database decides what is ownerless (isOrgItemOwnerless,
 * loadOwnerlessOrgItemIds); it is false for everything else.
 *
 * One function, because five read paths apply this rule (the single-item
 * checks, the accessible-project list, the document picker and the
 * organization's own resource list) and they must never disagree. It mirrors
 * the SQL project_access_role / skill_access_role.
 */
export function resolveOrgContentRole(input: {
    isCreator: boolean;
    orgRole: OrgRole;
    override: OrgAccessOverrideRole | null | undefined;
    visibility: unknown;
    ownerless: boolean;
}): ProjectRole | null {
    if (input.isCreator) return "owner";
    if (
        isOrgOwner(input.orgRole) &&
        (input.visibility === "organization" || input.ownerless)
    )
        return "owner";
    if (input.override === "deny") return null;
    if (input.override) return input.override;
    return input.visibility === "organization" ? "editor" : null;
}

/**
 * Whether an organization's private project or skill has no Owner left
 * among its current members, which is when its organization's owners take
 * it over. Asked of the database so the list RPCs and these checks reach
 * the same answer. Fails closed: an unanswered question is "no", and an
 * organization owner then has no more access than any other member.
 */
export async function isOrgItemOwnerless(
    db: Db,
    kind: "project" | "skill",
    itemId: string,
): Promise<boolean> {
    const { data, error } = await db.rpc("org_item_is_ownerless", {
        p_kind: kind,
        p_item_id: itemId,
    });
    return !error && data === true;
}

/**
 * The private projects and skills without an Owner in the given
 * organizations, for filters over many rows. Pass only the organizations
 * the caller OWNS: nobody else's verdict depends on it, and with none there
 * is nothing to ask. Fails closed, like isOrgItemOwnerless.
 */
export async function loadOwnerlessOrgItemIds(
    db: Db,
    ownedOrgIds: string[],
): Promise<{ projects: Set<string>; skills: Set<string> }> {
    const ownerless = { projects: new Set<string>(), skills: new Set<string>() };
    if (ownedOrgIds.length === 0) return ownerless;
    const { data, error } = await db.rpc("ownerless_org_item_ids", {
        p_org_ids: ownedOrgIds,
    });
    if (error || !Array.isArray(data)) return ownerless;
    for (const row of data as { kind?: unknown; item_id?: unknown }[]) {
        if (typeof row.item_id !== "string") continue;
        if (row.kind === "project") ownerless.projects.add(row.item_id);
        else if (row.kind === "skill") ownerless.skills.add(row.item_id);
    }
    return ownerless;
}

/**
 * LiTT C2 (docs/UPSTREAM_SYNC_PLAN.md §3): of `projectIds`, the ones bound to
 * a private matter the caller is not an active member of. Such a project is
 * invisible to them whatever any other rule says — creator, organization
 * owner, "ownerless" takeover, organization visibility or a direct grant.
 *
 * Asked of the database (private_matter_denied_project_ids), the batch twin
 * of the first branch of public.project_access_role, so every read path and
 * every list RPC reach one answer. Throws when it cannot be answered: an
 * unanswered question must not admit anyone.
 */
export async function loadPrivateMatterDeniedProjectIds(
    db: Db,
    userId: string,
    projectIds: string[],
): Promise<Set<string>> {
    const denied = new Set<string>();
    for (const batch of chunkArray([...new Set(projectIds)], 500)) {
        const { data, error } = await db.rpc("private_matter_denied_project_ids", {
            p_user_id: userId,
            p_project_ids: batch,
        });
        if (error || !Array.isArray(data))
            throw new Error("Private matter access lookup failed", {
                cause: error ?? undefined,
            });
        for (const row of data as unknown[]) {
            const id =
                typeof row === "string"
                    ? row
                    : (row as { private_matter_denied_project_ids?: unknown } | null)
                          ?.private_matter_denied_project_ids;
            if (typeof id === "string") denied.add(id);
        }
    }
    return denied;
}

/** Single-project form of loadPrivateMatterDeniedProjectIds; fails closed. */
async function privateMatterDenied(
    db: Db,
    userId: string,
    projectId: string,
): Promise<boolean> {
    try {
        return (await loadPrivateMatterDeniedProjectIds(db, userId, [projectId])).has(projectId);
    } catch {
        return true;
    }
}

/** Normalize an email the way every grant/invitation row stores it. */
export function normalizeEmail(
    email: string | null | undefined,
): string | null {
    const normalized = (email ?? "").trim().toLowerCase();
    return normalized || null;
}

/**
 * The caller's role in a single org, or null if they are not a member (or the
 * id is not a uuid). A failed read throws.
 */
export async function getOrgRole(
    userId: string,
    orgId: string | null | undefined,
    db: Db,
): Promise<OrgRole | null> {
    if (!orgId) return null;
    const { data, error } = await db
        .from("org_members")
        .select("role, organizations!inner(id)")
        .is("organizations.deleted_at", null)
        .eq("org_id", orgId)
        .eq("user_id", userId)
        .maybeSingle();
    // An id that is not a uuid names nothing. A failed read is not "no role".
    if (error) {
        if (isMalformedUuidError(error)) return null;
        throw new Error("Failed to read the organization role", { cause: error });
    }
    const role = (data as { role?: string } | null)?.role;
    return isOrgRole(role) ? role : null;
}

/**
 * The role a direct access grant gives the caller on a project, or null when
 * they hold no grant. Grants are keyed by normalized email so an invitation
 * to share can be honoured before the recipient has an account.
 */
export async function getProjectGrantRole(
    projectId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<ProjectRole | null> {
    const email = normalizeEmail(userEmail);
    if (!email) return null;
    const { data } = await db
        .from("project_access_grants")
        .select("role")
        .eq("project_id", projectId)
        .eq("email", email)
        .maybeSingle();
    const role = (data as { role?: string } | null)?.role;
    return isProjectRole(role) ? role : null;
}

/**
 * Choose the org_id a newly created resource should carry. Content created
 * inside a project inherits that project's org; everything else is personal
 * (org_id null). An absent org is still the personal case: the account's
 * personal organization exists, but nothing is filed under it yet.
 *
 * Result-shaped because "the lookup failed" and "this is personal" must
 * never share a value. `null` is not a safe default here: it is the very
 * encoding of personal content, and personal content is what account
 * deletion destroys. A swallowed error at this seam filed a firm's upload
 * as its uploader's private property — invisible to org inheritance today,
 * destroyed with the uploader's account later. Callers refuse the request
 * instead of guessing the tenant.
 */
export async function resolveContentOrgId(
    db: Db,
    params: { projectId?: string | null },
): Promise<{ ok: true; orgId: string | null } | { ok: false; detail: string }> {
    if (!params.projectId) {
        // Filed under no project and no organization: personal.
        assertPersonalWorkspaceAllowed(undefined);
        return { ok: true, orgId: null };
    }
    const { data, error } = await db
        .from("projects")
        .select("org_id")
        .eq("id", params.projectId)
        .maybeSingle();
    if (error)
        return {
            ok: false,
            detail:
                error.message ?? "Failed to resolve the project's organization",
        };
    if (!data)
        return {
            ok: false,
            detail: "Project not found",
        };
    const orgId = (data as { org_id?: string | null }).org_id ?? null;
    // Filed under a personal project: personal.
    if (!orgId) assertPersonalWorkspaceAllowed(undefined);
    return { ok: true, orgId };
}

/**
 * The org_id for a chat or review started on its own, outside any project:
 * the organization whose workspace its author is working in, named by the
 * client as `org_id`, or null for Personal.
 *
 * The caller must belong to it. A person's own organization is not named
 * here: Personal is the absence of one.
 */
export async function resolveStandaloneOrgId(
    db: Db,
    params: { userId: string; orgId: unknown },
): Promise<{ ok: true; orgId: string | null } | { ok: false; detail: string }> {
    const { orgId } = params;
    if (orgId === undefined || orgId === null || orgId === "") {
        // Personal: refused for an account its firm manages.
        assertPersonalWorkspaceAllowed(params.userId);
        return { ok: true, orgId: null };
    }
    if (typeof orgId !== "string")
        return { ok: false, detail: "org_id must be a string" };
    const role = await getOrgRole(params.userId, orgId, db);
    if (!role || (await isPersonalOrg(db, orgId)))
        return {
            ok: false,
            detail: "You are not a member of that organization.",
        };
    return { ok: true, orgId };
}

/**
 * Whether the creator of content filed under `orgId` can still reach it:
 * always in Personal (no organization, or their own), and in a team
 * organization only while they are a member of it — the creator branch of
 * ensureSharedRowAccess, for content nobody else can be given, such as a
 * Word chat.
 */
export async function creatorCanReachWorkspace(
    db: Db,
    userId: string,
    orgId: string | null | undefined,
): Promise<boolean> {
    const teamOrgId = await teamOrgIdOf(db, orgId);
    return !teamOrgId || (await getOrgRole(userId, teamOrgId, db)) !== null;
}

type ProjectRow = {
    id: string;
    user_id: string | null;
    org_id?: string | null;
    visibility?: string | null;
};

export type ProjectAccess =
    | {
          ok: true;
          /** True when the caller created this row ("created by me"), which is
           *  provenance only — it grants no rights beyond the admin role the
           *  creator branch already derives. */
          isCreator: boolean;
          orgRole: OrgRole | null;
          projectRole: ProjectRole;
          project: ProjectRow;
      }
    | { ok: false };

export async function checkProjectAccess(
    projectId: string,
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<ProjectAccess> {
    const { data: project } = await db
        .from("projects")
        .select("id, user_id, org_id, visibility, archived_at")
        .eq("id", projectId)
        .maybeSingle();
    if (!project || project.archived_at) return { ok: false };
    const proj = project as ProjectRow;

    // LiTT C2: a private matter's project exists only for its team, before
    // every branch below (creator, owner, ownerless, public, direct grant).
    if (await privateMatterDenied(db, userId, proj.id)) return { ok: false };

    const isCreator = !!proj.user_id && proj.user_id === userId;

    // Organization scope is exclusive, and only a current member is in it:
    // somebody who has left the organization has no access, the creator
    // included. Inside it the project is private until shared or made public
    // (resolveOrgContentRole).
    if (proj.org_id) {
        const orgRole = await getOrgRole(userId, proj.org_id, db);
        if (!orgRole) return { ok: false };
        // The two verdicts that need nothing else read: the creator, and an
        // organization owner on a public project.
        if (
            isCreator ||
            (isOrgOwner(orgRole) && proj.visibility === "organization")
        )
            return {
                ok: true,
                isCreator,
                orgRole,
                projectRole: "owner",
                project: proj,
            };
        const override = await getOrgAccessOverrideRole(
            db,
            "project",
            proj.id,
            proj.org_id,
            userId,
        );
        // Fail closed: an unreadable override table must not admit a member
        // who may have been walled off.
        if (!override.ok) return { ok: false };
        const projectRole = resolveOrgContentRole({
            isCreator: false,
            orgRole,
            override: override.role,
            visibility: proj.visibility,
            // Only an organization owner's verdict on a private project
            // turns on this, so only then is it asked.
            ownerless:
                isOrgOwner(orgRole) && proj.visibility !== "organization"
                    ? await isOrgItemOwnerless(db, "project", proj.id)
                    : false,
        });
        if (!projectRole) return { ok: false };
        return {
            ok: true,
            isCreator: false,
            orgRole,
            projectRole,
            project: proj,
        };
    }

    const grantRole = await getProjectGrantRole(proj.id, userEmail, db);
    const projectRole = isCreator ? "owner" : grantRole;
    if (!projectRole) return { ok: false };
    // A personal project: closed to an account its firm manages.
    assertPersonalWorkspaceAllowed(userId);
    return { ok: true, isCreator, orgRole: null, projectRole, project: proj };
}

/**
 * May this person add a document to this destination NOW? The one answer
 * every document a running turn creates asks for, at the moment it writes:
 * what the turn was allowed when it started decides nothing. Built only from
 * the verdicts above, so it can never disagree with them:
 *
 *   - inside a project: the project verdict, with `content.edit`;
 *   - otherwise in a firm's workspace: current membership of that firm;
 *   - otherwise in the personal workspace: open to the person (closed to an
 *     account its firm manages).
 *
 * Throws when a lookup cannot be answered by a verdict that reports it; the
 * caller must not write then.
 */
export async function mayAddDocumentNow(
    db: Db,
    destination: {
        userId: string;
        userEmail: string | null;
        projectId: string | null;
        orgId: string | null;
    },
): Promise<boolean> {
    const { userId, userEmail, projectId, orgId } = destination;
    try {
        if (projectId) {
            const access = await checkProjectAccess(
                projectId,
                userId,
                userEmail,
                db,
            );
            return access.ok && can(access.projectRole, "content.edit");
        }
        const teamOrgId = await teamOrgIdOf(db, orgId);
        if (teamOrgId) return (await getOrgRole(userId, teamOrgId, db)) !== null;
        assertPersonalWorkspaceAllowed(userId);
        return true;
    } catch (error) {
        // A closed personal workspace is a verdict, not a failure.
        if (error instanceof PersonalWorkspaceDisabledError) return false;
        throw error;
    }
}

/**
 * Has this person asked for their account to be erased? Work that runs on
 * after the request (a running turn, an upload being processed, an export
 * being built) asks this before it writes anything for them. Throws when the
 * state cannot be read; the caller must not write then.
 */
export async function accountErasureRequested(
    db: Db,
    userId: string,
): Promise<boolean> {
    const { data, error } = await db
        .from("user_profiles")
        .select("account_deletion_requested_at")
        .eq("user_id", userId)
        .maybeSingle();
    if (error) throw new Error("Failed to read account deletion state");
    return !!(data as { account_deletion_requested_at?: string | null } | null)
        ?.account_deletion_requested_at;
}

/** A personal project is private only while it has no direct grants. */
export async function projectHasSharedAudience(
    db: Db,
    projectId: string,
    orgId: string | null | undefined,
): Promise<boolean> {
    if (orgId) return true;
    const { data, error } = await db
        .from("project_access_grants")
        .select("id")
        .eq("project_id", projectId)
        .limit(1);
    if (error) throw new Error("Failed to resolve project audience");
    return (data ?? []).length > 0;
}

type ResourceAccess =
    | {
          ok: true;
          isCreator: boolean;
          orgRole: OrgRole | null;
          projectRole: ProjectRole;
      }
    | { ok: false };

/**
 * Some operations stay scoped to the person who made the row — replacing or
 * deleting one version of a document, moving a review between projects.
 * Those rules are about authorship, not tier, and they predate this module.
 *
 * They acquired a hole the moment account deletion started blanking
 * `user_id` instead of destroying an organization's content: a row can now
 * have no creator at all, and "only the creator may act" then means NOBODY
 * may act. The document is stranded inside a project the organization is
 * supposed to control — exactly the outcome detaching the row was meant to
 * prevent. So when the creator is gone, the container's Owners inherit the
 * operation. While a creator still exists, nothing changes: an Owner does
 * not get to reach into a colleague's versions.
 */
export function creatorScopedAllowed(
    access: { isCreator: boolean; projectRole: ProjectRole },
    creatorId: string | null | undefined,
): boolean {
    if (access.isCreator) return true;
    return !creatorId && can(access.projectRole, "container.delete");
}

/** Build the ResourceAccess for a derived project role. */
function resourceAccessFor(
    projectRole: ProjectRole,
    orgRole: OrgRole | null,
    isCreator: boolean,
): ResourceAccess {
    return { ok: true, isCreator, orgRole, projectRole };
}

async function organizationResourceAccess(
    // Playbooks resolve their own access (modules/playbooks), without the
    // ownerless take-over and audited admin access below.
    kind: Exclude<OrgResourceKind, "playbook">,
    row: {
        id: string;
        user_id: string | null;
        org_id?: string | null;
        visibility?: string | null;
    },
    userId: string,
    db: Db,
): Promise<ResourceAccess> {
    if (!row.org_id) return { ok: false };
    const orgRole = await getOrgRole(userId, row.org_id, db);
    if (!orgRole) return { ok: false };
    const isCreator = !!row.user_id && row.user_id === userId;
    if (
        isCreator ||
        (isOrgOwner(orgRole) && row.visibility === "organization")
    )
        return resourceAccessFor("owner", orgRole, isCreator);
    const override = await getOrgAccessOverrideRole(
        db,
        kind,
        row.id,
        row.org_id,
        userId,
    );
    if (!override.ok) return { ok: false };
    const role = resolveOrgContentRole({
        isCreator: false,
        orgRole,
        override: override.role,
        visibility: row.visibility,
        ownerless:
            isOrgOwner(orgRole) && row.visibility !== "organization"
                ? await isOrgItemOwnerless(db, kind, row.id)
                : false,
    });
    return role ? resourceAccessFor(role, orgRole, false) : { ok: false };
}

type SkillRow = {
    id: string;
    creator_authored?: boolean;
    user_id: string | null;
    org_id?: string | null;
    visibility?: string | null;
};

export type SkillAccess =
    | {
          ok: true;
          isCreator: boolean;
          orgRole: OrgRole | null;
          projectRole: ProjectRole;
          skill: SkillRow;
      }
    | { ok: false };

/** Resolve a skill through exactly one scope: organization or direct. */
export async function checkSkillAccess(
    skillId: string,
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<SkillAccess> {
    const { data } = await db
        .from("skills")
        .select("id, user_id, org_id, visibility, archived_at, creator_authored")
        .eq("id", skillId)
        .maybeSingle();
    if (!data || data.archived_at) return { ok: false };
    const skill = data as SkillRow;
    const isCreator = !!skill.user_id && skill.user_id === userId;

    if (skill.org_id) {
        const access = await organizationResourceAccess(
            "skill",
            skill,
            userId,
            db,
        );
        return access.ok
            ? { ...access, skill }
            : { ok: false };
    }

    if (isCreator) {
        // A personal skill: closed to an account its firm manages.
        assertPersonalWorkspaceAllowed(userId);
        return {
            ok: true,
            isCreator: true,
            orgRole: null,
            projectRole: "owner",
            skill,
        };
    }
    const email = normalizeEmail(userEmail);
    if (!email) return { ok: false };
    // An exact match is correct because BOTH sides are canonical:
    // normalizeEmail trims and lowercases the caller's address, and
    // skill_shares.shared_with_email carries a lowercase CHECK (added by
    // migration 20260917_01, which also folded the legacy mixed-case rows).
    // Before that constraint a mixed-case row listed for its recipient via
    // get_skills_overview — which lowers both sides — and then missed
    // here, so the skill 404'd the moment they opened it.
    const { data: share, error } = await db
        .from("skill_shares")
        .select("role")
        .eq("skill_id", skillId)
        .eq("shared_with_email", email)
        .maybeSingle();
    if (error) return { ok: false };
    const role = (share as { role?: unknown } | null)?.role;
    if (!isProjectRole(role)) return { ok: false };
    assertPersonalWorkspaceAllowed(userId);
    return {
        ok: true,
        isCreator: false,
        orgRole: null,
        projectRole: role,
        skill,
    };
}

/**
 * A skill published to the whole firm runs in other members' assistants. Being
 * a member (even with a named edit grant) does not confer the power to change
 * its title, instructions, columns or assets: only its creator and the firm's
 * owners do. Everyone else can use it.
 */
export function canEditPublishedSkill(access: {
    isCreator: boolean;
    orgRole: OrgRole | null;
}): boolean {
    return access.isCreator || isOrgOwner(access.orgRole);
}

/** The role that decides who changes a skill's content (not who can open it or who it is shared with). */
export function skillContentRole(
    access: Extract<SkillAccess, { ok: true }>,
): ProjectRole {
    return access.skill.visibility === "organization" &&
        !canEditPublishedSkill(access)
        ? "viewer"
        : access.projectRole;
}

/**
 * Check whether the current user can access a document the caller has
 * already loaded (saves a round-trip vs. having the helper re-fetch).
 * Project and skill documents inherit their container role exactly.
 * `isCreator` remains row provenance: a project Owner is not the creator of a
 * colleague's document, while that colleague does not gain extra permissions
 * beyond the inherited container role.
 */
export async function ensureDocAccess(
    doc: {
        id?: string;
        user_id: string | null;
        project_id: string | null;
        org_id?: string | null;
        skill_id?: string | null;
        // A document in a matter's Papelera is reached by nothing until it is
        // restored. A caller that selects the row carries this column; the
        // Papelera's own actions (documents.trash.ts) pass it as null.
        trashed_at: string | null;
    },
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<ResourceAccess> {
    if (doc.trashed_at) return { ok: false };
    if (doc.project_id) {
        const access = await checkProjectAccess(
            doc.project_id,
            userId,
            userEmail,
            db,
        );
        return access.ok
            ? resourceAccessFor(
                  access.projectRole,
                  access.orgRole,
                  !!doc.user_id && doc.user_id === userId,
              )
            : { ok: false };
    }
    if (doc.skill_id) {
        const access = await checkSkillAccess(
            doc.skill_id,
            userId,
            userEmail,
            db,
        );
        return access.ok
            ? resourceAccessFor(
                  skillContentRole(access),
                  access.orgRole,
                  !!doc.user_id && doc.user_id === userId,
              )
            : { ok: false };
    }
    // A document that sits in no project or skill has nothing to be
    // shared through: it is its uploader's alone, in Personal and in an
    // organization's workspace alike. The organization's owners have no
    // implicit access. Departure transfers referenced files or archives
    // unshared files. In a team organization the uploader must still be a member.
    const isCreator = !!doc.user_id && doc.user_id === userId;
    // LiTT C2: no administrative path reaches another member's document.
    if (!isCreator) return { ok: false };
    const teamOrgId = await teamOrgIdOf(db, doc.org_id);
    if (!teamOrgId) {
        // A personal document: closed to an account its firm manages.
        assertPersonalWorkspaceAllowed(userId);
        return resourceAccessFor("owner", null, true);
    }
    const orgRole = await getOrgRole(userId, teamOrgId, db);
    return orgRole
        ? resourceAccessFor("owner", orgRole, true)
        : { ok: false };
}

/** Reuse only shared container/membership verdicts within one authorized batch. */
export function createDocumentAccessChecker(userId: string, userEmail: string | null | undefined, db: Db) {
    const shared = new Map<string, Promise<ResourceAccess>>();
    return async (doc: Parameters<typeof ensureDocAccess>[0]): Promise<ResourceAccess> => {
        // Checked before the shared verdict: the container's verdict is not the document's.
        if (doc.trashed_at) return { ok: false };
        const key = doc.project_id ? `project:${doc.project_id}`
            : doc.skill_id ? `skill:${doc.skill_id}`
            : doc.user_id === userId && doc.org_id ? `creator-org:${doc.org_id}` : null;
        if (!key) return ensureDocAccess(doc, userId, userEmail, db);
        let pending = shared.get(key);
        if (!pending) { pending = ensureDocAccess(doc, userId, userEmail, db); shared.set(key, pending); }
        const access = await pending;
        // A shared role never shares the uploader's provenance.
        return access.ok ? { ...access, isCreator: !!doc.user_id && doc.user_id === userId } : access;
    };
}

/**
 * The review/chat twin of createDocumentAccessChecker, for callers that
 * authorize many rows at once (data exports). A project child's verdict is
 * its project's, so each project is checked once; a creator's own
 * standalone rows depend only on their organization membership, so that is
 * resolved once per organization. Anything else (a non-creator's standalone
 * row, reached through a per-row grant) is still checked row by row.
 */
export function createSharedRowAccessChecker(
    kind: "tabular_review" | "chat",
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
) {
    const projects = new Map<string, ReturnType<typeof checkProjectAccess>>();
    const creatorOrgs = new Map<string, Promise<ResourceAccess>>();
    return async (row: Parameters<typeof ensureSharedRowAccess>[1]): Promise<ResourceAccess> => {
        const isCreator = !!row.user_id && row.user_id === userId;
        if (row.project_id) {
            let pending = projects.get(row.project_id);
            if (!pending) {
                pending = checkProjectAccess(row.project_id, userId, userEmail, db);
                projects.set(row.project_id, pending);
            }
            const access = await pending;
            return access.ok
                ? resourceAccessFor(access.projectRole, access.orgRole, isCreator)
                : { ok: false };
        }
        if (!isCreator) return ensureSharedRowAccess(kind, row, userId, userEmail, db);
        const key = row.org_id ?? "";
        let pending = creatorOrgs.get(key);
        if (!pending) {
            pending = ensureSharedRowAccess(kind, row, userId, userEmail, db);
            creatorOrgs.set(key, pending);
        }
        return pending;
    };
}

/**
 * Shared derivation for tabular reviews and assistant chats. Project children
 * inherit the project role exactly.
 *
 * A standalone row in a team organization belongs to that organization and
 * is private to its author: only current members reach it at all (its author
 * included), its author is its Owner, and a direct grant gives a member its
 * role. Organization owners have no implicit access. Unshared work is
 * archived when its final owner leaves and must be recovered before use.
 * public.standalone_org_access_role is the SQL twin.
 *
 * Any other standalone row is personal: its creator, and whoever it is
 * shared with by email.
 */
async function ensureSharedRowAccess(
    kind: ContentGrantKind,
    row: {
        id: string;
        user_id: string | null;
        project_id: string | null;
        org_id?: string | null;
    },
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<ResourceAccess> {
    if (row.project_id) {
        const access = await checkProjectAccess(
            row.project_id,
            userId,
            userEmail,
            db,
        );
        return access.ok
            ? resourceAccessFor(
                  access.projectRole,
                  access.orgRole,
                  !!row.user_id && row.user_id === userId,
              )
            : { ok: false };
    }
    const isCreator = !!row.user_id && row.user_id === userId;
    const orgId = await teamOrgIdOf(db, row.org_id);
    if (orgId) {
        const orgRole = await getOrgRole(userId, orgId, db);
        if (!orgRole) return { ok: false };
        if (isCreator) return resourceAccessFor("owner", orgRole, true);
        const granted = await getContentGrantRole(
            db,
            kind,
            row.id,
            userEmail,
        );
        return granted
            ? resourceAccessFor(granted, orgRole, false)
            : { ok: false };
    }
    // A personal review or chat: closed to an account its firm manages.
    if (isCreator) {
        assertPersonalWorkspaceAllowed(userId);
        return resourceAccessFor("owner", null, true);
    }
    const role = await getContentGrantRole(
        db,
        kind,
        row.id,
        userEmail,
    );
    if (!role) return { ok: false };
    assertPersonalWorkspaceAllowed(userId);
    return resourceAccessFor(role, null, false);
}

/**
 * Same shape as `ensureDocAccess`, for tabular_reviews: creator, direct
 * grant, or inherited project access, using one exclusive scope.
 */
export async function ensureReviewAccess(
    review: {
        id: string;
        user_id: string | null;
        project_id: string | null;
        org_id?: string | null;
    },
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<ResourceAccess> {
    return ensureSharedRowAccess("tabular_review", review, userId, userEmail, db);
}

/**
 * Same shape as `ensureReviewAccess`, for assistant chats. A project chat
 * inherits the project verdict; a standalone chat is its author's, shared
 * through direct grants, in Personal or in the organization it was started
 * in.
 *
 * `get_chats_overview` mirrors this predicate branch for branch — keep the
 * two in lockstep, or a chat becomes openable by URL while staying invisible
 * in the list.
 */
export async function ensureChatAccess(
    chat: {
        id: string;
        user_id: string | null;
        project_id: string | null;
        org_id?: string | null;
    },
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<ResourceAccess> {
    return ensureSharedRowAccess("chat", chat, userId, userEmail, db);
}

/**
 * Filter user-supplied document IDs down to documents the caller can read.
 *
 * Tabular review routes accept document IDs from request bodies. Without this
 * check, a caller with access to any review could attach arbitrary document
 * UUIDs and later cause /generate or /regenerate-cell to extract those bytes.
 */
export async function filterAccessibleDocumentIds(
    documentIds: string[],
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<string[]> {
    if (documentIds.length === 0) return [];
    type DocumentAccessRow = {
        id: string;
        user_id: string | null;
        project_id: string | null;
        skill_id?: string | null;
        org_id?: string | null;
        trashed_at: string | null;
    };
    const accessibleIds: string[] = [];
    const check = createDocumentAccessChecker(userId, userEmail, db);
    // Keep UUID filters below the gateway's request/header limits, as in the
    // add-on asset lookup. A failed batch is not an empty permissions verdict.
    for (const batch of chunkArray([...new Set(documentIds)], 50)) {
        const { data, error } = await db
            .from("documents")
            .select("id, user_id, project_id, skill_id, org_id, trashed_at")
            .in("id", batch);
        if (error) {
            throw new Error("Document access lookup failed", { cause: error });
        }
        // What is in a matter's Papelera is not readable by anything derived from
        // it either (a chat, a review cell, a memory line) until it is restored.
        const verdicts = await mapWithConcurrency(
            ((data ?? []) as DocumentAccessRow[]).filter((doc) => !doc.trashed_at), 5, async (doc) => ({
                id: doc.id,
                readable: (await check(doc)).ok,
            }),
        );
        accessibleIds.push(
            ...verdicts.filter((entry) => entry.readable).map((entry) => entry.id),
        );
    }
    return accessibleIds;
}

/** Of `documentIds`, those filed in `projectId` (a missing document is in no project). */
export async function documentIdsInProject(
    db: Db,
    documentIds: readonly string[],
    projectId: string,
): Promise<Set<string>> {
    const inProject = new Set<string>();
    for (const batch of chunkArray([...new Set(documentIds)], 50)) {
        const { data, error } = await db
            .from("documents")
            .select("id, project_id")
            .in("id", batch);
        if (error) {
            throw new Error("Document project lookup failed", { cause: error });
        }
        for (const doc of (data ?? []) as { id: string; project_id: string | null }[]) {
            if (doc.project_id === projectId) inProject.add(doc.id);
        }
    }
    return inProject;
}

export type DerivedReader = {
    userId: string;
    userEmail: string | null | undefined;
};

/**
 * Keep the derived copies (a chat message that quotes documents, a review
 * cell, a memory line) whose every source document the reader can open now.
 * Authorization when the copy was made is not authorization to read it later:
 * the person may have left the firm, been walled out of the matter, or the
 * document may be gone.
 *
 * `sourcesOf(item)` returns the item's source document ids, or null when its
 * provenance is unknown; unknown is withheld. An item with no sources is not
 * derived from a document and is kept. One lookup covers the whole batch; a
 * lookup that fails throws, so the caller fails closed.
 */
export async function keepReadableDerived<T>(
    db: Db,
    reader: DerivedReader,
    items: readonly T[],
    sourcesOf: (item: T) => readonly string[] | null,
): Promise<T[]> {
    const sources = items.map(sourcesOf);
    const ids = [...new Set(sources.flatMap((list) => list ?? []))];
    const readable = new Set(
        await filterAccessibleDocumentIds(ids, reader.userId, reader.userEmail, db),
    );
    return items.filter((_, index) => {
        const list = sources[index];
        return list !== null && list.every((id) => readable.has(id));
    });
}

const ACCESSIBLE_PROJECTS_PAGE_SIZE = 1000;
/** Guards a runaway loop, not a product limit. */
const ACCESSIBLE_PROJECTS_MAX_PAGES = 200;

/**
 * A read that fails is NOT an empty read. Every query in listAccessibleProjectIds
 * decides what the caller may see, and PostgREST answers a failed query with
 * `data: null` plus an `error` — which `?? []` used to turn into "no rows".
 * For the deny-override read that meant an unreadable override table (a
 * transient DB error, a statement timeout, a revoked grant) silently widened
 * the scope to every org project, including the walled ones; for a paged
 * scan it meant a firm silently lost every project past the failing page.
 * The picker (routes/projects.ts) already refuses on a denial-read error;
 * this helper now does the same, and its two callers handle the throw: the
 * audit query turns it into a 500 and the memory-archive job retries.
 */
function accessReadFailed(
    what: string,
    error: { message?: string | null } | null | undefined,
): Error {
    // The PostgREST error rides along as `cause` so a caller that logs it
    // still sees code/details/hint, not just this sentence.
    return new Error(
        `[listAccessibleProjectIds] ${what} failed: ${error?.message ?? "unknown error"}`,
        { cause: error ?? undefined },
    );
}

async function pageProjectRows<T>(
    fetchPage: (
        from: number,
        to: number,
    ) => PromiseLike<{
        data: T[] | null;
        error?: { message?: string | null } | null;
    }>,
    readDescription = "project page read",
): Promise<T[]> {
    const rows: T[] = [];
    for (let page = 0; page < ACCESSIBLE_PROJECTS_MAX_PAGES; page += 1) {
        const from = page * ACCESSIBLE_PROJECTS_PAGE_SIZE;
        const { data, error } = await fetchPage(
            from,
            from + ACCESSIBLE_PROJECTS_PAGE_SIZE - 1,
        );
        if (error) throw accessReadFailed(readDescription, error);
        const batch = (data ?? []) as T[];
        rows.push(...batch);
        if (batch.length < ACCESSIBLE_PROJECTS_PAGE_SIZE) return rows;
    }
    // Partial deny results are unsafe: an omitted denial looks like access.
    throw accessReadFailed(readDescription, {
        message: "Pagination limit reached",
    });
}

/**
 * Returns the set of project IDs the user can access — projects they created,
 * any project they hold an access grant on, and any project in an org they
 * belong to. Used to scope chat lists and similar collection queries.
 *
 * Written as bounded, paged project and override reads, and
 * deliberately not as `checkProjectAccess` per row. The previous shape issued
 * an unordered, unpaged `.in("org_id", …)` — silently truncated by PostgREST's
 * db-max-rows, so a large firm's audit trail simply lost the projects past the
 * cap — and then fanned out one verdict per org project, each of which is
 * itself two or three round trips. A firm with a few hundred matters paid
 * ~1000 sequential queries for one chat-list request. Paging by `id` (the
 * primary key, so the order is total and stable across pages) makes the reads
 * complete; re-deriving the org verdict inline from the same rules
 * checkProjectAccess applies makes them cheap.
 */
export async function listAccessibleProjectIds(
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<string[]> {
    const normalizedEmail = normalizeEmail(userEmail);

    // Roles decide ordinary sharing and eligibility for explicitly logged access.
    const { data: membershipRows, error: membershipError } = await db
        .from("org_members")
        .select("org_id, role, organizations!inner(id)")
        .is("organizations.deleted_at", null)
        .eq("user_id", userId);
    if (membershipError)
        throw accessReadFailed("org membership read", membershipError);
    const orgRoleByOrgId = new Map<string, string>();
    for (const row of (membershipRows ?? []) as {
        org_id?: string | null;
        role?: string | null;
    }[]) {
        if (row.org_id) orgRoleByOrgId.set(row.org_id, row.role ?? "");
    }
    const orgIds = [...orgRoleByOrgId.keys()];

    const { data: grants, error: grantsError } = normalizedEmail
        ? await db
              .from("project_access_grants")
              .select("project_id")
              .eq("email", normalizedEmail)
        : { data: [] as { project_id?: string | null }[], error: null };
    if (grantsError) throw accessReadFailed("access grant read", grantsError);
    const grantIds = [
        ...new Set(
            ((grants ?? []) as { project_id?: string | null }[])
                .map((grant) => grant.project_id)
                .filter((id): id is string => !!id),
        ),
    ];

    const [personalOwned, personalGranted, orgProjects, overrides] =
        await Promise.all([
            // Personal projects the caller created. Their ORG projects are
            // resolved by the org branch instead, because a creator who has
            // left the org no longer has access to them — exactly what
            // checkProjectAccess answers.
            pageProjectRows<{ id: string }>((from, to) =>
                db
                    .from("projects")
                    .select("id")
                    .eq("user_id", userId)
                    .is("org_id", null)
                    .order("id", { ascending: true })
                    .range(from, to),
            ),
            grantIds.length
                ? pageProjectRows<{ id: string }>((from, to) =>
                      db
                          .from("projects")
                          .select("id")
                          .in("id", grantIds)
                          .is("org_id", null)
                          .order("id", { ascending: true })
                          .range(from, to),
                  )
                : Promise.resolve([] as { id: string }[]),
            orgIds.length
                ? pageProjectRows<{
                      id: string;
                      user_id: string | null;
                      org_id: string;
                      visibility: string | null;
                  }>((from, to) =>
                      db
                          .from("projects")
                          .select("id, user_id, org_id, visibility, archived_at")
                          .in("org_id", orgIds)
                          .is("archived_at", null)
                          .order("id", { ascending: true })
                          .range(from, to),
                  )
                : Promise.resolve(
                      [] as {
                          id: string;
                          user_id: string | null;
                          org_id: string;
                          visibility: string | null;
                      }[],
                  ),
            // Every override the caller holds, not only the denials: in an
            // organization a project is private until shared, so a grant is
            // what ADMITS them as often as a denial is what excludes them.
            // Paged like the projects — a capped response would both drop
            // grants and admit walled matters beyond the first 1,000 rows.
            orgIds.length
                ? pageProjectRows<{ project_id: string; role: string }>(
                      (from, to) =>
                          db
                              .from("project_org_access_overrides")
                              .select("project_id, role")
                              .in("org_id", orgIds)
                              .eq("user_id", userId)
                              .order("project_id", { ascending: true })
                              .range(from, to),
                      "access override read",
                  )
                : Promise.resolve([] as { project_id: string; role: string }[]),
        ]);

    const overrideByProjectId = new Map(
        overrides.map((row) => [row.project_id, row.role]),
    );
    const ownerless = await loadOwnerlessOrgItemIds(
        db,
        orgIds.filter((orgId) => orgRoleByOrgId.get(orgId) === "owner"),
    );

    const ids = new Set<string>();
    for (const project of personalOwned) ids.add(project.id);
    for (const project of personalGranted) ids.add(project.id);
    for (const project of orgProjects) {
        // The same verdict checkProjectAccess reaches, re-derived inline.
        const orgRole = orgRoleByOrgId.get(project.org_id);
        if (!isOrgRole(orgRole)) continue;
        const override = overrideByProjectId.get(project.id);
        const role = resolveOrgContentRole({
            isCreator: !!project.user_id && project.user_id === userId,
            orgRole,
            override: isOrgAccessOverrideRole(override) ? override : null,
            visibility: project.visibility,
            ownerless: ownerless.projects.has(project.id),
        });
        if (role) ids.add(project.id);
    }
    // LiTT C2: whatever admitted it, a private matter's project leaves the
    // list for everyone outside its team. Throws like the reads above.
    const denied = await loadPrivateMatterDeniedProjectIds(db, userId, [...ids]);
    return [...ids].filter((id) => !denied.has(id));
}

/** Candidate ids per query; keeps each `in (...)` filter inside URL limits. */
const PROJECT_BATCH_SIZE = 100;

/**
 * Of `projectIds`, the projects the user can open, each with its `org_id`:
 * the set form of `checkProjectAccess`, for a bounded list of candidates
 * (a selector, the works of a review list) where asking per project is an N+1.
 *
 * It reaches checkProjectAccess's verdict from the same rules, applied to
 * rows read once for the whole list: archived projects are out; an
 * organization's project needs a CURRENT member (organization not deleted)
 * and then goes through resolveOrgContentRole with the member's override and
 * the ownerless set; a personal project is its creator's or holds a direct
 * grant on the user's email; and a private matter's project leaves for
 * everyone outside its team (loadPrivateMatterDeniedProjectIds), whatever
 * admitted it. A read that fails throws, so an unanswered question admits
 * nobody; callers map the throw to a failure.
 */
export async function loadOpenableProjects(
    db: Db,
    userId: string,
    userEmail: string | null | undefined,
    projectIds: readonly string[],
): Promise<Map<string, { orgId: string | null }>> {
    const opened = new Map<string, { orgId: string | null }>();
    const unique = [...new Set(projectIds)];
    if (unique.length === 0) return opened;
    const email = normalizeEmail(userEmail);

    type Candidate = {
        id: string;
        user_id: string | null;
        org_id: string | null;
        visibility: string | null;
        archived_at: string | null;
    };
    const projects: Candidate[] = [];
    for (const batch of chunkArray(unique, PROJECT_BATCH_SIZE)) {
        const { data, error } = await db
            .from("projects")
            .select("id, user_id, org_id, visibility, archived_at")
            .in("id", batch);
        if (error) throw accessReadFailed("project read", error);
        projects.push(...((data ?? []) as Candidate[]).filter((row) => !row.archived_at));
    }
    if (projects.length === 0) return opened;

    const orgIds = [...new Set(projects.map((p) => p.org_id).filter((id): id is string => !!id))];
    const personalIds = projects.filter((p) => !p.org_id).map((p) => p.id);
    const orgProjectIds = projects.filter((p) => p.org_id).map((p) => p.id);

    const orgRoleByOrgId = new Map<string, OrgRole>();
    if (orgIds.length) {
        const { data, error } = await db
            .from("org_members")
            .select("org_id, role, organizations!inner(id)")
            .is("organizations.deleted_at", null)
            .eq("user_id", userId)
            .in("org_id", orgIds);
        if (error) throw accessReadFailed("org membership read", error);
        for (const row of (data ?? []) as { org_id?: string | null; role?: string | null }[]) {
            if (row.org_id && isOrgRole(row.role)) orgRoleByOrgId.set(row.org_id, row.role);
        }
    }

    const grantedIds = new Set<string>();
    if (email && personalIds.length) {
        for (const batch of chunkArray(personalIds, PROJECT_BATCH_SIZE)) {
            const { data, error } = await db
                .from("project_access_grants")
                .select("project_id")
                .eq("email", email)
                .in("project_id", batch);
            if (error) throw accessReadFailed("access grant read", error);
            for (const row of (data ?? []) as { project_id?: string | null }[])
                if (row.project_id) grantedIds.add(row.project_id);
        }
    }

    const overrideByProjectId = new Map<string, string>();
    const orgOf = new Map(projects.map((p) => [p.id, p.org_id]));
    if (orgProjectIds.length) {
        for (const batch of chunkArray(orgProjectIds, PROJECT_BATCH_SIZE)) {
            const { data, error } = await db
                .from("project_org_access_overrides")
                .select("project_id, org_id, role")
                .eq("user_id", userId)
                .in("project_id", batch);
            if (error) throw accessReadFailed("access override read", error);
            // As getOrgAccessOverrideRole: the row must be this project's org's.
            for (const row of (data ?? []) as { project_id: string; org_id: string; role: string }[])
                if (row.org_id === orgOf.get(row.project_id)) overrideByProjectId.set(row.project_id, row.role);
        }
    }
    const ownerless = await loadOwnerlessOrgItemIds(
        db,
        orgIds.filter((orgId) => orgRoleByOrgId.get(orgId) === "owner"),
    );

    const admitted: Candidate[] = [];
    for (const project of projects) {
        if (!project.org_id) {
            if ((!!project.user_id && project.user_id === userId) || grantedIds.has(project.id))
                admitted.push(project);
            continue;
        }
        const orgRole = orgRoleByOrgId.get(project.org_id);
        if (!orgRole) continue;
        const override = overrideByProjectId.get(project.id);
        const role = resolveOrgContentRole({
            isCreator: !!project.user_id && project.user_id === userId,
            orgRole,
            override: isOrgAccessOverrideRole(override) ? override : null,
            visibility: project.visibility,
            ownerless: ownerless.projects.has(project.id),
        });
        if (role) admitted.push(project);
    }
    const denied = await loadPrivateMatterDeniedProjectIds(
        db,
        userId,
        admitted.map((p) => p.id),
    );
    for (const project of admitted)
        if (!denied.has(project.id)) opened.set(project.id, { orgId: project.org_id });
    return opened;
}

/**
 * Whether someone with this access may delete the row itself: a matter, or a
 * review (the container). The single-item delete routes and the Settings
 * bulk deletes all ask exactly this.
 */
export function mayDeleteContainer(access: { projectRole: ProjectRole }): boolean {
    return can(access.projectRole, "container.delete");
}

/**
 * Whether someone with this access may delete a conversation: the owner of
 * its matter, or its author while they can still edit there (authorship
 * never restores write access after a downgrade to Viewer).
 */
export function mayDeleteChat(access: {
    isCreator: boolean;
    projectRole: ProjectRole;
}): boolean {
    return (
        mayDeleteContainer(access) ||
        (access.isCreator && can(access.projectRole, "content.edit"))
    );
}

/**
 * Whether `userId`, with this access to the REVIEW, may change or delete a
 * conversation inside it that `chatUserId` wrote (see creatorScopedAllowed).
 */
export function mayChangeReviewChat(
    access: { projectRole: ProjectRole },
    chatUserId: string | null | undefined,
    userId: string,
): boolean {
    return creatorScopedAllowed(
        {
            isCreator: !!chatUserId && chatUserId === userId,
            projectRole: access.projectRole,
        },
        chatUserId,
    );
}

type DeletableRow = {
    id: string;
    user_id: string | null;
    project_id: string | null;
    org_id?: string | null;
};

/**
 * Split rows into the ones `userId` may delete through the single-item route
 * right now and the rest, for a bulk delete. Reviews and chats use the same
 * verdict as ensureReviewAccess / ensureChatAccess and the same capability
 * rule as the routes; matters are checked once each, not once per row. The
 * reads that list the rows throw when they fail, so the caller deletes
 * nothing. The per-row lookups reused here (matter, membership, override and
 * grant) answer "no" when the database errors, as they do for the single-item
 * routes: a row whose verdict could not be obtained is kept, exactly as the
 * single-item route would refuse it, and counts in `kept`; rows judged on
 * lookups that answered are still deleted.
 */
export async function splitRowsByDeleteRule<T extends DeletableRow>(
    kind: "tabular_review" | "chat",
    rows: readonly T[],
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<{ deletable: T[]; kept: T[] }> {
    const check = createSharedRowAccessChecker(kind, userId, userEmail, db);
    const deletable: T[] = [];
    const kept: T[] = [];
    for (const row of rows) {
        const access = await check(row);
        const allowed =
            access.ok &&
            (kind === "chat" ? mayDeleteChat(access) : mayDeleteContainer(access));
        (allowed ? deletable : kept).push(row);
    }
    return { deletable, kept };
}

/**
 * The review conversations of `userId` that the single-conversation delete
 * (ensureReviewChatWriteAccess) would allow: the review must be one the
 * person can still open, then the conversation's own author rule applies.
 * `reviews` are the rows the conversations belong to.
 */
export async function splitReviewChatsByDeleteRule<
    C extends { review_id: string | null; user_id: string | null },
>(
    chats: readonly C[],
    reviews: readonly DeletableRow[],
    userId: string,
    userEmail: string | null | undefined,
    db: Db,
): Promise<{ deletable: C[]; kept: C[] }> {
    const check = createSharedRowAccessChecker("tabular_review", userId, userEmail, db);
    const reviewById = new Map(reviews.map((review) => [review.id, review]));
    const verdicts = new Map<string, Promise<ResourceAccess>>();
    const deletable: C[] = [];
    const kept: C[] = [];
    for (const chat of chats) {
        const review = chat.review_id ? reviewById.get(chat.review_id) : undefined;
        let access: ResourceAccess = { ok: false };
        if (review) {
            let pending = verdicts.get(review.id);
            if (!pending) {
                pending = check(review);
                verdicts.set(review.id, pending);
            }
            access = await pending;
        }
        (access.ok && mayChangeReviewChat(access, chat.user_id, userId) ? deletable : kept).push(chat);
    }
    return { deletable, kept };
}
