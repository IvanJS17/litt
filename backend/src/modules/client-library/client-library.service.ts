/**
 * Facade of the client-library module: the document versions a lawyer of a
 * retainer matter marks as "for the client", listed and recorded
 * insert-only (docs/client-library.md), and the client's people authorized to
 * ask the assistant about it.
 */

export { getClientLibrary } from "./client-library.read";
export { markClientLibraryDocument, unmarkClientLibraryDocument } from "./client-library.write";
export { getClientAuthorizedPeople, isAuthorizedClientSender } from "./client-library.people.read";
export { addClientAuthorizedPerson, reconfirmClientAuthorizedPerson, removeClientAuthorizedPerson } from "./client-library.people.write";
export { closeClientAccount, closeAccountOfRemovedPerson, createClientAccount, isClientAccountUsable, normalizeClientEmail } from "./client-library.accounts";
export type { ClientAccount, ClientAccountClosed, ClientAccountUnusableReason, ClientAccountUsable } from "./client-library.accounts";
export { getWhatsappDoorSwitch, isWhatsappDoorOn, setWhatsappDoorSwitch } from "./client-library.whatsapp";
export { answerClientQuestion } from "./client-library.assistant";
export { tryClientAssistant } from "./client-library.assistant.try";
export { getClientRequestAnswers, readAnswerPieces } from "./client-library.answers.read";
export type { AnswerPiece } from "./client-library.answers.read";
export { approveClientAnswer, removeClientAnswerPiece, retryClientAnswerSend, saveClientAnswerDraft } from "./client-library.answers.write";
export { listDonnaConversations, CLIENT_CONVERSATIONS_BAD_PAGE_CODE } from "./client-library.conversations.read";
export { recordDonnaDelivery } from "./client-library.conversations.record";
export { answerSendBlocker, recordAnswerEvent } from "./client-library.answers.send";
export type { AnswerNotSentReason } from "./client-library.answers.shared";
export { escalateClientQuestion, escalationIntakeKey } from "./client-library.assistant.escalate";
export type { EscalateClientQuestionInput, EscalationOutcome } from "./client-library.assistant.escalate";
export { DOOR_CLIENT_REPLIES, doorAnswerReply, ESCALATION_CLIENT_REPLIES, escalationClientReply } from "./client-library.assistant.shared";
export { recordedText } from "./client-library.assistant.shared";
export type { AssistantResult, ReplyLocale } from "./client-library.assistant.shared";
export { getAnswerCap, setAnswerCap, mexicoCityMonth, DEFAULT_MONTHLY_ANSWER_CAP } from "./client-library.assistant.cap";
export { inviteClientPerson, findClientInvitationFirm, getClientInvitationCheck } from "./client-library.invitations";
export { CLIENT_INVITATION_TTL_HOURS } from "./client-library.invitations.shared";
export { beginClientTotpSetup, completeClientInvitation, acceptCurrentClientTerms } from "./client-library.credentials";
export type { CompletedClientInvitation } from "./client-library.credentials";
export { endClientSession, getClientSelf, resolveClientSession, startClientSession, verifyClientCredentials } from "./client-library.sessions";
export type { ResolvedClientSession } from "./client-library.sessions";
export { askDonnaAsClient } from "./client-library.portal.ask";
export { getPortalPieceText, listPortalPieces, listPortalQuestions, listPortalRequests } from "./client-library.portal.read";
export { CLIENT_MESSAGE_ID_INVALID_CODE, CLIENT_QUESTIONS_BAD_PAGE_CODE } from "./client-library.portal.shared";
export { portalUnavailableReply, PORTAL_UNAVAILABLE_REPLIES } from "./client-library.assistant.shared";
export { askDonnaViaMcp, getClientMcpStanding, mcpQuestionMessageId } from "./client-library.mcp";
export type { ClientMcpStanding } from "./client-library.mcp";
export { sendClientDraft, resetClientDraftLimits } from "./client-library.mcp.draft";
export type { SentClientDraft } from "./client-library.mcp.draft";
export {
  CLIENT_DRAFT_INVALID_CODE,
  CLIENT_DRAFT_LIMIT_CODE,
  CLIENT_DRAFT_TOO_LARGE_CODE,
  CLIENT_DRAFT_TYPE_CODE,
  CLIENT_DRAFT_UNAVAILABLE_CODE,
} from "./client-library.mcp.draft";
