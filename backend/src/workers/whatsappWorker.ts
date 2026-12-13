import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createServerSupabase } from "../lib/supabase";
import { envInt } from "../lib/runtimeConfig";
import {
  DEFAULT_MAX_SESSIONS,
  WhatsappManager,
  createBaileysTransport,
  ANSWER_TICK_MS,
  BATCH_TICK_MS,
  createAnswerOutbox,
  createBatchRunner,
  createDonnaDoor,
  createIngest,
  createWhatsappSink,
  whatsappEnabled,
} from "../modules/whatsapp/whatsapp.service";

let manager: WhatsappManager | null = null;
let batchTimer: ReturnType<typeof setInterval> | null = null;
let answerTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Starts the process that holds the firms' WhatsApp connections (docs/whatsapp.md).
 * Not part of `WORKER_REGISTRY`: that list runs inside the API process, and the
 * connections must not. Returns null, starting nothing, when the link is off.
 */
export function startWhatsappWorker(): WhatsappManager | null {
  if (!whatsappEnabled()) return null;
  if (manager) return manager;
  const db = createServerSupabase();
  const door = createDonnaDoor({ db });
  const live = new WhatsappManager({
    db,
    transport: createBaileysTransport(),
    ingest: createIngest({ db, sink: createWhatsappSink({ db, door }) }),
    holder: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
    maxSessions: envInt("WHATSAPP_MAX_SESSIONS", DEFAULT_MAX_SESSIONS),
  });
  manager = live;
  manager.start();
  // The answers a lawyer approved are sent from here, the only process with the connection: every few seconds, one pass at a time.
  const answers = createAnswerOutbox({ db, door, sockets: { canSend: (orgId) => live.canSend(orgId), send: (orgId, groupJid, text, quoted) => live.sendToGroup(orgId, groupJid, text, quoted) } });
  let sending = false;
  answerTimer = setInterval(() => {
    if (sending) return;
    sending = true;
    answers.tick().catch(() => {}).finally(() => (sending = false));
  }, ANSWER_TICK_MS);
  answerTimer.unref?.();
  // Closing the batches of the groups' messages (conversation documents, requests): every half minute, one pass at a time.
  const batches = createBatchRunner({ db });
  void batches.startup().catch(() => {});
  let running = false;
  batchTimer = setInterval(() => {
    if (running) return;
    running = true;
    batches.tick().catch(() => {}).finally(() => (running = false));
  }, BATCH_TICK_MS);
  batchTimer.unref?.();
  return manager;
}

export async function stopWhatsappWorker(): Promise<void> {
  const current = manager;
  manager = null;
  if (batchTimer) clearInterval(batchTimer);
  batchTimer = null;
  if (answerTimer) clearInterval(answerTimer);
  answerTimer = null;
  await current?.stop();
}
