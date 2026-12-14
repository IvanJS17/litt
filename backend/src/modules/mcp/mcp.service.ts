// Facade of the MCP module: what the rest of the backend may call.
// The HTTP surface is mounted from mcp.routes.ts (app.ts).

export { mcpConfig, mcpConfigurationProblem, MCP_SCOPES } from "./mcp.config";
export { markSessionsEnded } from "./mcp.grants";
// The client's connections (C7-6): the consent page and «Apps conectadas» of the client portal.
export { decideClientConsent, getClientConsentView } from "./mcp.consent.client";
export type { ClientConsentView } from "./mcp.consent.client";
export { listGrantsForClientAccount, revokeClientConnection } from "./mcp.grants";
export type { ClientGrantSummary } from "./mcp.grants";
