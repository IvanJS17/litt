/** Facade of the client-portal module (docs/client-accounts.md): what the client's namespace asks of the client library. */

export {
  acceptCurrentClientTerms,
  askDonnaAsClient,
  beginClientTotpSetup,
  completeClientInvitation,
  endClientSession,
  findClientInvitationFirm,
  getClientInvitationCheck,
  getClientSelf,
  getPortalPieceText,
  listPortalPieces,
  listPortalQuestions,
  listPortalRequests,
  resolveClientSession,
  startClientSession,
  verifyClientCredentials,
} from "../client-library/client-library.service";
// The client's connections to their own AI (C7-6): the consent page and «Apps conectadas».
export {
  decideClientConsent,
  getClientConsentView,
  listGrantsForClientAccount,
  mcpConfig,
  revokeClientConnection,
} from "../mcp/mcp.service";
export type { ClientConsentView, ClientGrantSummary } from "../mcp/mcp.service";
export type { CompletedClientInvitation, ResolvedClientSession } from "../client-library/client-library.service";
