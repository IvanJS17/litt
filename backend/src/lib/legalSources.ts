// Legal sources: remote MCP servers whose results LiTT can cite and reopen.
//
// A legal source is an entry of the registry below plus a deployment setting
// that gives its address. The entry fixes, in code, what a firm cannot change:
// the tools the assistant may use (a closed, read-only list), the longest
// argument each tool takes and how large a result may be. The address comes
// from `LITT_LEGAL_SOURCES` (`id=https://host/mcp`, entries separated by
// commas), so staging may point elsewhere and no address is written in code.
//
// Every person connects with their own account through the connectors' OAuth
// sign-in; there is no key of LiTT's and nothing is shared between firms.
// Whether a workspace uses a source at all is a switch of that workspace
// (organizations.legal_sources_enabled, user_profiles.legal_sources_enabled),
// off until someone turns it on.

import type { Db } from "./supabase";

export const CONTEXTLEX_SOURCE_ID = "contextlex-mx";

export type LegalSourceEntry = {
    readonly id: string;
    /** The name shown to people and used for the connector. */
    readonly displayName: string;
    /** The only tools of the server the assistant is offered or may run. */
    readonly allowedTools: readonly string[];
    /**
     * Tools LiTT runs only when the person asks for them by pressing a button
     * (never offered to the assistant), with the person's own connection.
     */
    readonly userTools: readonly string[];
    /** The longest string each tool takes, per argument; others are unchecked. */
    readonly argumentLimits: Readonly<Record<string, Readonly<Record<string, number>>>>;
    /**
     * Characters of a result the model may receive, in place of the general
     * MAX_MCP_RESULT_CHARS, for this server only. A provision is returned in
     * full (the server has no truncation flag), so a long article must fit.
     */
    readonly resultChars: number;
    /** Calls the server allows a person per minute. */
    readonly callsPerMinute: number;
};

export const CONTEXTLEX_ENTRY: LegalSourceEntry = {
    id: CONTEXTLEX_SOURCE_ID,
    displayName: "ContextLex MX",
    allowedTools: [
        "resolve_instrument",
        "search_legislation",
        "get_provision",
        "list_provisions",
        "list_coverage",
        "validate_citation",
        "compare_versions",
        "search_jurisprudence",
        "get_jurisprudence",
    ],
    userTools: ["review_foundations"],
    argumentLimits: {
        review_foundations: { text: 250_000 },
        resolve_instrument: { query: 500 },
        search_legislation: { query: 500 },
        get_provision: { instrument: 300, provision: 500 },
        list_provisions: { instrument: 300 },
        list_coverage: { query: 120 },
        validate_citation: { instrument: 500, provision: 500 },
        compare_versions: { instrument: 300 },
        search_jurisprudence: { query: 200 },
    },
    resultChars: 200_000,
    callsPerMinute: 60,
};

/** Every source LiTT knows how to use; a deployment turns on the ones it names. */
export const LEGAL_SOURCE_ENTRIES: readonly LegalSourceEntry[] = [CONTEXTLEX_ENTRY];

export type ConfiguredLegalSource = LegalSourceEntry & { readonly url: string };

function parseSourceUrl(value: string): URL | null {
    try {
        const url = new URL(value);
        const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
        if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) return null;
        if (url.username || url.password || url.search || url.hash) return null;
        return url;
    } catch {
        return null;
    }
}

function canonicalForm(url: URL): string {
    let path = url.pathname;
    while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    return `${url.origin}${path}`;
}

/**
 * Whether `serverUrl` is exactly the source's configured address: the same
 * origin and path, without credentials, query or fragment. A server anywhere
 * else is never treated as the source.
 */
export function isCanonicalSourceUrl(serverUrl: string, canonicalUrl: string): boolean {
    const server = parseSourceUrl(serverUrl);
    const canonical = parseSourceUrl(canonicalUrl);
    return !!server && !!canonical && canonicalForm(server) === canonicalForm(canonical);
}

/** The sources this deployment turned on, with their addresses. */
export function configuredLegalSources(
    env: Record<string, string | undefined> = process.env,
): ConfiguredLegalSource[] {
    const raw = env.LITT_LEGAL_SOURCES;
    if (!raw || raw.length > 4_000) return [];
    const sources: ConfiguredLegalSource[] = [];
    for (const part of raw.split(/[,\s]+/)) {
        const at = part.indexOf("=");
        if (at < 1) continue;
        const entry = LEGAL_SOURCE_ENTRIES.find((candidate) => candidate.id === part.slice(0, at));
        const url = parseSourceUrl(part.slice(at + 1));
        if (!entry || !url || sources.some((source) => source.id === entry.id)) continue;
        sources.push({ ...entry, url: canonicalForm(url) });
    }
    return sources;
}

/** The configured source whose address is `serverUrl`, or null. */
export function legalSourceForServerUrl(
    serverUrl: string,
    env: Record<string, string | undefined> = process.env,
): ConfiguredLegalSource | null {
    return (
        configuredLegalSources(env).find((source) => isCanonicalSourceUrl(serverUrl, source.url)) ??
        null
    );
}

/** On the closed list, or a button's tool when the person pressed the button. */
export function legalSourceToolAllowed(
    source: LegalSourceEntry,
    toolName: string,
    userInitiated: boolean,
): boolean {
    return (
        source.allowedTools.includes(toolName) ||
        (userInitiated && source.userTools.includes(toolName))
    );
}

/**
 * Why a call to a source's tool cannot go out, in words for the model, or
 * null when it can: the tool is not on the closed list, or an argument is
 * longer than the server takes.
 */
export function legalSourceCallProblem(
    source: LegalSourceEntry,
    toolName: string,
    args: Record<string, unknown>,
    userInitiated = false,
): string | null {
    if (!legalSourceToolAllowed(source, toolName, userInitiated)) {
        return `${source.displayName} does not offer the tool ${toolName} in LiTT.`;
    }
    for (const [name, max] of Object.entries(source.argumentLimits[toolName] ?? {})) {
        const value = args[name];
        if (typeof value === "string" && value.length > max) {
            return `The argument ${name} is longer than ${max} characters; shorten it.`;
        }
    }
    return null;
}

/**
 * The arguments LiTT actually sends: a provision is read without its
 * neighbours, which would triple the size of the answer for text nobody asked
 * for.
 */
export function legalSourceCallArguments(
    toolName: string,
    args: Record<string, unknown>,
): Record<string, unknown> {
    return toolName === "get_provision" ? { ...args, include_context: false } : args;
}

const callTimes = new Map<string, number[]>();

/**
 * Takes one call from the person's minute on a source, or refuses when the
 * minute is used up, so the server's own limit is not what stops the work.
 */
export function takeLegalSourceCall(
    key: string,
    source: LegalSourceEntry,
    now: number = Date.now(),
): boolean {
    const recent = (callTimes.get(key) ?? []).filter((time) => now - time < 60_000);
    if (recent.length >= source.callsPerMinute) {
        callTimes.set(key, recent);
        return false;
    }
    recent.push(now);
    callTimes.set(key, recent);
    if (callTimes.size > 5_000) {
        for (const [candidate, times] of callTimes) {
            if (times.every((time) => now - time >= 60_000)) callTimes.delete(candidate);
        }
    }
    return true;
}

/**
 * Whether the workspace has legal sources turned on: a firm's switch for a
 * team organization, the person's own for their personal space. A read that
 * fails counts as off, so a source is never used on a guess.
 */
export async function legalSourcesEnabledFor(
    db: Db,
    userId: string,
    teamOrgId: string | null,
): Promise<boolean> {
    try {
        const query = teamOrgId
            ? db.from("organizations").select("legal_sources_enabled").eq("id", teamOrgId)
            : db.from("user_profiles").select("legal_sources_enabled").eq("user_id", userId);
        const { data, error } = await query.maybeSingle();
        if (error) return false;
        return (data as { legal_sources_enabled?: boolean } | null)?.legal_sources_enabled === true;
    } catch {
        return false;
    }
}

/** What was searched, as sent, for the line shown beside the answer. */
export function summarizeSearch(args: Record<string, unknown>): string {
    const parts: string[] = [];
    for (const key of ["query", "instrument", "provision", "registro_digital", "as_of"]) {
        const value = args[key];
        if (typeof value === "string" && value.trim()) parts.push(value.trim());
        else if (typeof value === "number") parts.push(String(value));
    }
    return parts.join(" · ").slice(0, 300);
}
