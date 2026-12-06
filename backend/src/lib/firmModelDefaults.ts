// What a firm sets for its workspace beyond the keys: the model behind each
// internal task (titles, tabular reviews, memory curation) and
// web search. Stored in organizations.model_search_defaults (20261204_01),
// written by modules/orgs/orgs.modelDefaults.ts.
//
// Inside the firm's workspace a member's own choice stands when the firm
// offers that model (its keys and its router lists, the same test the chat
// uses), and otherwise the firm's default takes its place. Web search is off
// for everyone when the firm turns it off, and can be tied to one search
// service. Personal work never passes through here. A conversation's own
// model is not touched: it is chosen per request and never falls back.

import { builtInModelIds, resolveModel, type UserApiKeys } from "./llm";
import { providerForModel } from "./llm/models";
import { keyProviderFor } from "./modelKeyProvider";
import { configuredModelSummaries } from "./llm/registry";
import { hasApiKeyForModel } from "./modelSelection";
import { isRouterModelSelected, type RouterModelSelections } from "./routerModels";
import type { Db } from "./supabase";
import {
    isWebSearchBackend,
    type WebSearchBackend,
    type WebSearchSettings,
} from "./webSearch";

export const FIRM_MODEL_FIELDS = [
    "title_model",
    "tabular_model",
    "memory_curator_model",
] as const;
export type FirmModelField = (typeof FIRM_MODEL_FIELDS)[number];

/** Why Donna's channel work cannot run for a firm (docs/email-intake.md). */
export const DONNA_MODEL_REQUIRED_CODE = "donna_model_required";
export const DONNA_FIRM_KEY_REQUIRED_CODE = "donna_firm_key_required";

export type FirmModelSearchDefaults = {
    models: Partial<Record<FirmModelField, string>>;
    /**
     * «Modelo de Donna»: the one model Donna uses for work with no person
     * behind it (an email sent directly to her, a group). Not an internal
     * task default: a member's choices never fall back to it.
     */
    donna_model: string | null;
    web_search: {
        /** false: no one in the firm's workspace searches the web. */
        enabled: boolean;
        /** The one search service the firm's workspace uses; null: each person's choice. */
        backend: WebSearchBackend | null;
    };
};

export const NO_FIRM_DEFAULTS: FirmModelSearchDefaults = {
    models: {},
    donna_model: null,
    web_search: { enabled: true, backend: null },
};

/** Reads the stored object; anything it does not recognise is ignored. */
export function parseFirmDefaults(stored: unknown): FirmModelSearchDefaults {
    const record =
        stored && typeof stored === "object" && !Array.isArray(stored)
            ? (stored as Record<string, unknown>)
            : {};
    const models: FirmModelSearchDefaults["models"] = {};
    for (const field of FIRM_MODEL_FIELDS) {
        const value = record[field];
        if (typeof value === "string" && value.trim()) models[field] = value.trim();
    }
    const search =
        record.web_search &&
        typeof record.web_search === "object" &&
        !Array.isArray(record.web_search)
            ? (record.web_search as Record<string, unknown>)
            : {};
    const donna = typeof record.donna_model === "string" ? record.donna_model.trim() : "";
    return {
        models,
        donna_model: donna || null,
        web_search: {
            enabled: typeof search.enabled === "boolean" ? search.enabled : true,
            backend:
                typeof search.backend === "string" && isWebSearchBackend(search.backend)
                    ? search.backend
                    : null,
        },
    };
}

/** The object to store: only what differs from "the firm sets nothing". */
export function toStoredFirmDefaults(defaults: FirmModelSearchDefaults): Record<string, unknown> {
    const stored: Record<string, unknown> = { ...defaults.models };
    if (defaults.donna_model) stored.donna_model = defaults.donna_model;
    const { enabled, backend } = defaults.web_search;
    if (!enabled || backend) {
        stored.web_search = {
            ...(enabled ? {} : { enabled }),
            ...(backend ? { backend } : {}),
        };
    }
    return stored;
}

/** The column or the whole feature is not there yet: deployed before migrating. */
function isNotMigrated(error: unknown): boolean {
    const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
    return (
        (code === "42703" || code === "PGRST204") &&
        typeof message === "string" &&
        message.includes("model_search_defaults")
    );
}

export async function loadFirmDefaults(db: Db, orgId: string): Promise<FirmModelSearchDefaults> {
    const { data, error } = await db
        .from("organizations")
        .select("model_search_defaults")
        .eq("id", orgId)
        .maybeSingle();
    if (error) {
        if (isNotMigrated(error)) return NO_FIRM_DEFAULTS;
        throw error;
    }
    return parseFirmDefaults(
        (data as { model_search_defaults?: unknown } | null)?.model_search_defaults,
    );
}

/** Whether `model` can run on these keys and router lists, as the chat decides it. */
export function modelOffered(
    model: string,
    apiKeys: UserApiKeys,
    routerModels: RouterModelSelections,
): boolean {
    try {
        return (
            !!resolveModel(model, "") &&
            isRouterModelSelected(model, routerModels) &&
            hasApiKeyForModel(model, apiKeys)
        );
    } catch {
        return false;
    }
}

/**
 * Whether Donna's channel work may run `model`: it must be on offer AND run on
 * a key the firm itself saved. The deployment's key and a person's key are
 * never the firm's, and a model that needs no key is not charged to the firm.
 */
export function donnaModelOffered(
    model: string,
    apiKeys: UserApiKeys,
    routerModels: RouterModelSelections,
): boolean {
    if (!modelOffered(model, apiKeys, routerModels)) return false;
    try {
        const keyProvider = keyProviderFor(providerForModel(model), model);
        return !!keyProvider && apiKeys.keySources?.[keyProvider] === "org";
    } catch {
        return false;
    }
}

/** The models Donna's channel work may be set to: see `donnaModelOffered`. */
export function donnaOfferedModelIds(
    apiKeys: UserApiKeys,
    routerModels: RouterModelSelections,
): string[] {
    return offeredModelIds(apiKeys, routerModels).filter((model) =>
        donnaModelOffered(model, apiKeys, routerModels),
    );
}

/**
 * Every model these keys and router lists offer: the one list the firm's
 * picker shows and the server checks a default against.
 */
export function offeredModelIds(
    apiKeys: UserApiKeys,
    routerModels: RouterModelSelections,
): string[] {
    const routed = Object.entries(routerModels).flatMap(([router, ids]) =>
        ids.map((id) => `${router}/${id}`),
    );
    const candidates = new Set([
        ...builtInModelIds(),
        ...configuredModelSummaries().map((model) => model.id),
        ...routed,
    ]);
    return [...candidates].filter((model) => modelOffered(model, apiKeys, routerModels));
}

type Governed = {
    title_model: string | null;
    tabular_model: string | null;
    memory_curator_model: string | null;
    web_search: WebSearchSettings;
};

/**
 * `settings` as they are inside the firm's workspace. `apiKeys` and
 * `routerModels` are the ones that govern this member there.
 */
export function applyFirmDefaults<T extends Governed>(
    settings: T,
    firm: FirmModelSearchDefaults,
    apiKeys: UserApiKeys,
    routerModels: RouterModelSelections,
): T {
    const result: T = { ...settings };
    for (const field of FIRM_MODEL_FIELDS) {
        const own = settings[field];
        if (own && modelOffered(own, apiKeys, routerModels)) continue;
        const fallback = firm.models[field];
        result[field] =
            fallback && modelOffered(fallback, apiKeys, routerModels) ? fallback : null;
    }
    const { enabled, backend } = firm.web_search;
    // The firm picks the service for the families the member has on; a family
    // the member turned off stays off, and the firm's master switch wins.
    const own = settings.web_search;
    const pick = <Own extends string>(current: Own): Own | WebSearchBackend =>
        current === "off" || !backend ? current : backend;
    result.web_search = !enabled
        ? { ...own, enabled: false }
        : { ...own, claude: pick(own.claude), openai: pick(own.openai), other: pick(own.other) };
    return result;
}
