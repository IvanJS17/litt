import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createServerSupabase } from "../lib/supabase";
import { envInt } from "../lib/runtimeConfig";
import {
  DEFAULT_MAX_SESSIONS,
  WhatsappManager,
  createBaileysTransport,
  BATCH_TICK_MS,
  createBatchRunner,
  createDonnaDoor,
  createIngest,
  createWhatsappSink,
  whatsappEnabled,
} from "../modules/whatsapp/whatsapp.service";

let manager: WhatsappManager | null = null;
let batchTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Starts the process that holds the firms' WhatsApp connections (docs/whatsapp.md).
 * Not part of `WORKER_REGISTRY`: that list runs inside the API process, and the
 * connections must not. Returns null, starting nothing, when the link is off.
 */
export function startWhatsappWorker(): WhatsappManager | null {
  if (!whatsappEnabled()) return null;
  if (manager) return manager;
  const db = createServerSupabase();
  manager = new WhatsappManager({
    db,
    transport: createBaileysTransport(),
    ingest: createIngest({ db, sink: createWhatsappSink({ db, door: createDonnaDoor({ db }) }) }),
    holder: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
    maxSessions: envInt("WHATSAPP_MAX_SESSIONS", DEFAULT_MAX_SESSIONS),
  });
  manager.start();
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
  await current?.stop();
}
