/**
 * Facade of the email-intake module: a firm's mailbox read over IMAP into draft
 * requests for a lawyer to review (docs/email-intake.md).
 */

export {
  addRule,
  connectMailbox,
  deleteRule,
  disconnectMailbox,
  getEmailIntakeSettings,
  listIntakeMatters,
  setRuleDirect,
  testMailbox,
} from "./emailIntake.settings";
export {
  addPersonalRule,
  assignPersonalMessage,
  authorizeMember,
  connectPersonalMailbox,
  deletePersonalRule,
  disconnectPersonalMailbox,
  discardPersonalMessage,
  getPersonalSettings,
  listAuthorizations,
  listPersonalInbox,
  revokeMember,
} from "./emailIntake.personal";
export { authorizedPersonalMailboxOrgIds } from "./emailIntake.access";
export { assignMessage, discardMessage, listInbox } from "./emailIntake.inbox";
export { enqueueDueEmailIntakePolls, handleEmailIntakePoll } from "./emailIntake.poll";
export { handleEmailIntakeDeliver, markEmailIntakeDeliverFailed } from "./emailIntake.deliver";
export { TEST_TOO_SOON_CODE } from "./emailIntake.shared";
