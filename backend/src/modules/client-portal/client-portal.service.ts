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
export type { CompletedClientInvitation, ResolvedClientSession } from "../client-library/client-library.service";
