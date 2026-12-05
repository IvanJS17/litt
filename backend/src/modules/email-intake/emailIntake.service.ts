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
  testMailbox,
} from "./emailIntake.settings";
export { assignMessage, discardMessage, listInbox } from "./emailIntake.inbox";
export { enqueueDueEmailIntakePolls, handleEmailIntakePoll, purgeExpiredIntake } from "./emailIntake.poll";
export { handleEmailIntakeDeliver, markEmailIntakeDeliverFailed } from "./emailIntake.deliver";
export { TEST_TOO_SOON_CODE } from "./emailIntake.shared";
