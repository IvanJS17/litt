import { trimChars } from "../modelJsonFence";

export type { Db } from "../supabase";

export type McpTransport = "streamable_http";
export type McpAuthType = "none" | "bearer" | "oauth";
export type McpConnectorAuthConfig = {
    bearerToken?: string;
    headers?: Record<string, string>;
    /** Origin of the server URL these credentials were entered for. */
    origin?: string;
};

export type McpConnectorSummary = {
    id: string;
    name: string;
    transport: McpTransport;
    serverUrl: string;
    authType: McpAuthType;
    enabled: boolean;
    /** Write tools wait for the user's approval in the conversation. */
    requireWriteApproval: boolean;
    /** Disables write tools while preserving individual tool choices. */
    readOnly?: boolean;
    hasAuthConfig: boolean;
    customHeaderKeys: string[];
    oauthConnected: boolean;
    toolPolicy: Record<string, unknown>;
    tools: McpToolSummary[];
    toolCount: number;
    createdAt: string;
    updatedAt: string;
};

export type McpToolSummary = {
    id: string;
    toolName: string;
    openaiToolName: string;
    title: string | null;
    description: string | null;
    enabled: boolean;
    readOnly: boolean;
    destructive: boolean;
    /** Potentially changes data, including tools without read-only annotations. */
    write: boolean;
    lastSeenAt: string;
};

export type { McpToolEvent } from "@mike/contracts";
import type { ConnectorApprovalItem, McpToolEvent } from "@mike/contracts";

/**
 * A successful connector call as the server answered it, for the code that
 * can recognise a citable source in it (the source-documents module). The
 * result is what the server sent, before it is cut for the model.
 */
export type McpCallRecord = {
    connectorId: string;
    serverUrl: string;
    toolName: string;
    arguments: Record<string, unknown>;
    result: unknown;
    /** The text the model received was cut: the source must not be promoted. */
    truncated: boolean;
};

/** What running a connector tool gives back to the caller. */
export type McpToolCallResult = {
    content: string;
    event: McpToolEvent;
    /** Set for a call that succeeded. */
    call?: McpCallRecord;
};

/** A tool to run on whichever of a person's connectors is that server. */
export type McpServerToolRequest = {
    serverUrl: string;
    toolName: string;
    arguments: Record<string, unknown>;
    /** The connector a citation was read through, when the person still has it. */
    preferConnectorId?: string;
    /**
     * The person pressed a button that sends this call (a document review):
     * the source's button tools may run, which the assistant's never can.
     */
    userInitiated?: boolean;
    /**
     * LiTT's own scheduled work asks (never the assistant or a button): the
     * source's system tools may run, with this person's connection.
     */
    systemInitiated?: boolean;
};

/**
 * What to do with a connector tool call: run it now, pause for the user's
 * approval, or answer without running (the tool is unavailable or failed to
 * prepare). Shared by MCP, Google Workspace and Google Drive.
 */
export type ConnectorCallPlan =
    | { type: "run" }
    | { type: "approval"; item: Omit<ConnectorApprovalItem, "id"> }
    | { type: "result"; content: string; event: McpToolEvent };

export type ConnectorRow = {
    id: string;
    user_id: string;
    name: string;
    transport: McpTransport;
    server_url: string;
    auth_type: McpAuthType;
    enabled: boolean;
    require_write_approval?: boolean | null;
    read_only?: boolean;
    tool_policy: Record<string, unknown> | null;
    encrypted_auth_config: string | null;
    auth_config_iv: string | null;
    auth_config_tag: string | null;
    created_at: string;
    updated_at: string;
};

export type OAuthTokenRow = {
    id: string;
    /** Changes on interactive authorization, not access-token refresh. */
    grant_id?: string;
    connector_id: string;
    encrypted_access_token: string | null;
    access_token_iv: string | null;
    access_token_tag: string | null;
    encrypted_refresh_token: string | null;
    refresh_token_iv: string | null;
    refresh_token_tag: string | null;
    token_type: string | null;
    scope: string | null;
    expires_at: string | null;
    authorization_server: string | null;
    token_endpoint: string | null;
    client_id: string | null;
    encrypted_client_secret: string | null;
    client_secret_iv: string | null;
    client_secret_tag: string | null;
    resource: string | null;
    created_at: string;
    updated_at: string;
};

export type OAuthStateConfig = {
    codeVerifier: string;
    redirectUri: string;
    authorizationServer?: string;
    tokenEndpoint?: string;
    clientId?: string;
    clientSecret?: string;
    resource?: string;
    scope?: string;
};

export type OAuthMetadata = {
    authorizationServer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    scopesSupported?: string[];
};

export type ToolCacheRow = {
    id: string;
    connector_id: string;
    tool_name: string;
    openai_tool_name: string;
    title: string | null;
    description: string | null;
    input_schema: Record<string, unknown>;
    output_schema: Record<string, unknown> | null;
    annotations: Record<string, unknown> | null;
    enabled: boolean;
    /** Write tool: stored under its historical column name. */
    requires_confirmation: boolean;
    last_seen_at: string;
};

export const CLIENT_INFO = { name: "mike-mcp-client", version: "1.0.0" };
export const MAX_MCP_RESULT_CHARS = 60000;
export const MCP_REQUEST_TIMEOUT_MS = 30000;
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/;
export const MAX_CUSTOM_HEADERS = 20;
export const MAX_CUSTOM_HEADER_VALUE_LENGTH = 4096;
export const BLOCKED_METADATA_HOSTS = new Set([
    "metadata.google.internal",
    "instance-data",
]);

/**
 * A URL's hostname as the egress host checks compare it: lower-cased and
 * without a fully-qualified name's root dot(s). "localhost." and
 * "metadata.google.internal." are the same hosts as without the dot, and the
 * checks below compare names exactly.
 */
export function canonicalHostname(url: URL): string {
    return trimChars(url.hostname.toLowerCase(), "", ".");
}

/** Loopback and cloud-metadata names, which no guarded egress may reach. */
export function isBlockedHostname(hostname: string): boolean {
    return (
        hostname === "localhost" ||
        hostname.endsWith(".localhost") ||
        BLOCKED_METADATA_HOSTS.has(hostname)
    );
}
