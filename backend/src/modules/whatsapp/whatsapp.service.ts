/**
 * Facade of the whatsapp module: a firm links its own WhatsApp number, sees the
 * groups it is in, and assigns each one to a matter (docs/whatsapp.md). The
 * connection runs in its own process (`src/whatsapp.ts`).
 */

export { assignGroup, getQr, getWhatsappStatus, requestGroupRefresh, startLink, unassignGroup, unlink } from "./whatsapp.settings";
export { createIngest, dropAssignedMessage, type AssignedMessageSink, type Ingest, type IngestDecision } from "./whatsapp.ingest";
export { WhatsappManager, accountTail, type ManagerDeps } from "./whatsapp.manager";
export { createBaileysTransport } from "./whatsapp.baileys";
export { whatsappEnabled, ANSWER_TICK_MS, BATCH_TICK_MS, DEFAULT_MAX_SESSIONS, type WaTransport } from "./whatsapp.shared";
export { createWhatsappSink } from "./whatsapp.sink";
export { createBatchRunner, type BatchRunner } from "./whatsapp.batch";
export { createDonnaDoor, type DonnaDoor } from "./whatsapp.door";
export { createAnswerOutbox } from "./whatsapp.answers";
