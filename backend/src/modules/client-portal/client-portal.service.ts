/** Facade of the client-portal module (docs/client-accounts.md): what the client's namespace asks of the client library. */

export {
  acceptCurrentClientTerms,
  beginClientTotpSetup,
  completeClientInvitation,
  endClientSession,
  findClientInvitationFirm,
  getClientInvitationCheck,
  getClientSelf,
  resolveClientSession,
  startClientSession,
  verifyClientCredentials,
} from "../client-library/client-library.service";
export type { CompleteClientInvitationResult, CompletedClientInvitation, ResolvedClientSession } from "../client-library/client-library.service";
