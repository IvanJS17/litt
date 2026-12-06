// The firm's models and web search for its workspace: the default model for
// each internal task (titles, tabular reviews, memory curation)
// and whether web search is on in the firm's workspace, with which search
// service. Read by any member; changed by owners and administrators, with
// an insert-only event per change. How the settings reach each member is in
// lib/firmModelDefaults.ts.

import { getOrgRole, isOrgAdmin } from "../../lib/access";
import { recordAudit } from "../../lib/audit";
import {
    donnaModelOffered,
    donnaOfferedModelIds,
    FIRM_MODEL_FIELDS,
    loadFirmDefaults,
    offeredModelIds,
    toStoredFirmDefaults,
    type FirmModelField,
    type FirmModelSearchDefaults,
} from "../../lib/firmModelDefaults";
import { resolveModel } from "../../lib/llm";
import type { OrgResult } from "../../lib/orgs";
import { getFirmApiKeys } from "../../lib/providerCredentials/index";
import { getAllOrgRouterModels } from "../../lib/routerModels";
import type { Db } from "../../lib/supabase";
import { getUserModelSettings } from "../user/user.service";
import { isWebSearchBackend, type WebSearchBackend } from "../../lib/webSearch";

export type DonnaStatus = "no_model" | "no_key" | "ready";

export type OrgModelDefaultsView = {
    models: Record<FirmModelField, string | null>;
    web_search: { enabled: boolean; backend: WebSearchBackend | null };
    /** «Modelo de Donna»: the model of her channel work (no person behind it), or null. */
    donna_model: string | null;
    /**
     * Whether that work can run: `no_model` (none set), `no_key` (the firm has
     * no key of its own for it: it fails closed) or `ready`.
     */
    donna_status: DonnaStatus;
    can_manage: boolean;
    /**
     * The tabular model this person gets in the firm's workspace (their own
     * choice where the firm offers it, else the firm's default): what a new
     * review is preselected with. Null when there is none.
     */
    effective_tabular_model: string | null;
};

/** The one path to what applies to this person here: the settings the workspace uses. */
async function effectiveTabularModel(db: Db, userId: string, orgId: string): Promise<string | null> {
    return (await getUserModelSettings(userId, db, { orgId })).tabular_model;
}

/** Whether Donna's channel work can run on the firm's own key now. */
async function donnaStatus(db: Db, orgId: string, model: string | null): Promise<DonnaStatus> {
    if (!model) return "no_model";
    const [apiKeys, routerModels] = await Promise.all([
        getFirmApiKeys(orgId, db),
        getAllOrgRouterModels(orgId, db),
    ]);
    return donnaModelOffered(model, apiKeys, routerModels) ? "ready" : "no_key";
}

function toView(
    defaults: FirmModelSearchDefaults,
    canManage: boolean,
    effectiveTabular: string | null,
    status: DonnaStatus,
): OrgModelDefaultsView {
    return {
        donna_model: defaults.donna_model,
        donna_status: status,
        models: Object.fromEntries(
            FIRM_MODEL_FIELDS.map((field) => [field, defaults.models[field] ?? null]),
        ) as OrgModelDefaultsView["models"],
        web_search: defaults.web_search,
        can_manage: canManage,
        effective_tabular_model: effectiveTabular,
    };
}

const fail = (detail: string) => ({ ok: false as const, kind: "validation" as const, detail });

/** The models the firm offers: its own keys and the deployment's, and its router lists. */
async function loadOfferedModels(
    db: Db,
    orgId: string,
): Promise<{ models: string[]; donna: string[] }> {
    const [apiKeys, routerModels] = await Promise.all([
        getFirmApiKeys(orgId, db),
        getAllOrgRouterModels(orgId, db),
    ]);
    return {
        models: offeredModelIds(apiKeys, routerModels),
        donna: donnaOfferedModelIds(apiKeys, routerModels),
    };
}

/**
 * The list the firm's picker offers, and the one a default is checked
 * against when it is saved. Owners and administrators.
 */
export async function getOrgOfferedModels(
    db: Db,
    params: { actorId: string; orgId: string },
): Promise<OrgResult<{ models: string[]; donna_models: string[] }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };
    try {
        const offered = await loadOfferedModels(db, params.orgId);
        return { ok: true, models: offered.models, donna_models: offered.donna };
    } catch (error) {
        return { ok: false, kind: "db_error", detail: "Could not read the firm's models", error };
    }
}

export async function getOrgModelDefaults(
    db: Db,
    params: { actorId: string; orgId: string },
): Promise<OrgResult<{ settings: OrgModelDefaultsView }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    try {
        const [defaults, effective] = await Promise.all([
            loadFirmDefaults(db, params.orgId),
            effectiveTabularModel(db, params.actorId, params.orgId),
        ]);
        const status = await donnaStatus(db, params.orgId, defaults.donna_model);
        return { ok: true, settings: toView(defaults, isOrgAdmin(role), effective, status) };
    } catch (error) {
        return { ok: false, kind: "db_error", detail: "Could not read the firm's settings", error };
    }
}

/**
 * Change the firm's settings for models and web search. Only what the body
 * names changes; a model sent as null is cleared. A model must be one the
 * firm offers (its own keys, the deployment's, and the firm's router lists),
 * and a search service one the firm has saved a key for.
 */
export async function setOrgModelDefaults(
    db: Db,
    params: { actorId: string; actorEmail?: string | null; orgId: string; body: unknown },
): Promise<OrgResult<{ settings: OrgModelDefaultsView }>> {
    const role = await getOrgRole(params.actorId, params.orgId, db);
    if (!role) return { ok: false, kind: "not_found" };
    if (!isOrgAdmin(role)) return { ok: false, kind: "forbidden" };

    const body = params.body;
    if (!body || typeof body !== "object" || Array.isArray(body))
        return fail("Expected a JSON object");
    const raw = body as Record<string, unknown>;
    const allowed: string[] = [...FIRM_MODEL_FIELDS, "donna_model", "web_search"];
    const unknown = Object.keys(raw).find((key) => !allowed.includes(key));
    if (unknown) return fail(`Unsupported field: ${unknown}`);
    if (Object.keys(raw).length === 0) return fail(`Expected one of: ${allowed.join(", ")}`);

    let current: FirmModelSearchDefaults;
    try {
        current = await loadFirmDefaults(db, params.orgId);
    } catch (error) {
        return { ok: false, kind: "db_error", detail: "Could not read the firm's settings", error };
    }
    const next: FirmModelSearchDefaults = {
        models: { ...current.models },
        donna_model: current.donna_model,
        web_search: { ...current.web_search },
    };

    const named = FIRM_MODEL_FIELDS.filter((field) => raw[field] !== undefined && raw[field] !== null);
    const donnaNamed = raw.donna_model !== undefined && raw.donna_model !== null;
    if (named.length > 0 || donnaNamed) {
        const { models: offered, donna: donnaOffered } = await loadOfferedModels(db, params.orgId);
        if (donnaNamed) {
            const value = raw.donna_model;
            const model = typeof value === "string" ? resolveModel(value.trim(), "") : "";
            if (!model) return fail("donna_model must be a model or null");
            if (!donnaOffered.includes(model))
                return fail(`donna_model: ${model} does not run on a key the firm saved. Save the firm's key for it first.`);
            next.donna_model = model;
        }
        for (const field of named) {
            const value = raw[field];
            const model = typeof value === "string" ? resolveModel(value.trim(), "") : "";
            if (!model) return fail(`${field} must be a model or null`);
            if (!offered.includes(model))
                return fail(`${field}: the firm does not offer ${model}. Add its key or model first.`);
            next.models[field] = model;
        }
    }
    for (const field of FIRM_MODEL_FIELDS) if (raw[field] === null) delete next.models[field];
    if (raw.donna_model === null) next.donna_model = null;

    if (raw.web_search !== undefined) {
        const search = raw.web_search;
        if (!search || typeof search !== "object" || Array.isArray(search))
            return fail("web_search must be an object");
        const { enabled, backend, ...rest } = search as Record<string, unknown>;
        if (Object.keys(rest).length > 0) return fail(`Unsupported web_search field: ${Object.keys(rest)[0]}`);
        if (enabled !== undefined) {
            if (typeof enabled !== "boolean") return fail("web_search.enabled must be true or false");
            next.web_search.enabled = enabled;
        }
        if (backend === null) next.web_search.backend = null;
        else if (backend !== undefined) {
            if (typeof backend !== "string" || !isWebSearchBackend(backend))
                return fail("web_search.backend must be a search service or null");
            const { data, error } = await db
                .from("org_api_keys")
                .select("provider, enabled")
                .eq("org_id", params.orgId)
                .in("provider", [backend]);
            if (error) return { ok: false, kind: "db_error", detail: error.message, error };
            const saved = ((data ?? []) as { provider: string; enabled: boolean }[]).some(
                (row) => row.provider === backend && row.enabled !== false,
            );
            if (!saved) return fail(`The firm has no saved ${backend} key. Save it in Firm keys first.`);
            next.web_search.backend = backend;
        }
    }

    const { data: updated, error } = await db
        .from("organizations")
        .update({
            model_search_defaults: toStoredFirmDefaults(next),
            updated_at: new Date().toISOString(),
        })
        .eq("id", params.orgId)
        .select("id");
    if (error) return { ok: false, kind: "db_error", detail: error.message, error };
    if (!updated?.length) return { ok: false, kind: "not_found" };

    await recordAudit(db, {
        userId: params.actorId,
        userEmail: params.actorEmail ?? null,
        orgId: params.orgId,
        action: "org.model_search_defaults.changed",
        surface: "organization",
        detail: {
            org_id: params.orgId,
            old: toStoredFirmDefaults(current),
            new: toStoredFirmDefaults(next),
        },
    });
    // The change is saved; a failure to read what applies to this person must not undo it.
    const effective = await effectiveTabularModel(db, params.actorId, params.orgId).catch(() => null);
    const status = await donnaStatus(db, params.orgId, next.donna_model).catch(() =>
        next.donna_model ? ("no_key" as const) : ("no_model" as const),
    );
    return { ok: true, settings: toView(next, true, effective, status) };
}
