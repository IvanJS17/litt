// The WhatsApp worker's own entrypoint (docs/whatsapp.md):
//
//   node dist/whatsapp.js            (prod: the same image as the API, another command)
//   npx tsx src/whatsapp.ts          (dev)
//
// It holds the firms' WhatsApp connections, outside the API process. One process
// manages every linked firm; a firm's connection is held by whichever process
// holds its lease in the database, so a second process never fights over it.
// With WHATSAPP_ENABLED off it starts nothing and exits cleanly.

import "dotenv/config";
import "./logRedaction";
import "./instrument";

import { installUnexpectedErrorHandlers, unexpectedErrorSeen } from "./lib/processLifecycle";
import { drainStdout } from "./lib/log";
import { startWhatsappWorker, stopWhatsappWorker } from "./workers/whatsappWorker";

if (!startWhatsappWorker()) {
  console.log("WhatsApp link is off (WHATSAPP_ENABLED is not true): nothing to run");
  process.exit(0);
}
console.log("WhatsApp worker running");

// The connections hold the loop open, but only while one exists: a ref'd timer keeps the process up
// for the pass that looks for new links.
const keepAlive = setInterval(() => {}, 60_000);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown || unexpectedErrorSeen()) return;
  shuttingDown = true;
  console.log(`WhatsApp worker shutting down (${signal})`);
  clearInterval(keepAlive);
  const forceExit = setTimeout(() => {
    console.error("WhatsApp worker shutdown timed out - forcing exit");
    process.exit(1);
  }, 15_000);
  forceExit.unref();
  try {
    await stopWhatsappWorker();
    await drainStdout();
    process.exit(unexpectedErrorSeen() ? 1 : 0);
  } catch (error) {
    console.error("Error during WhatsApp worker shutdown", error);
    process.exit(1);
  }
}

installUnexpectedErrorHandlers({
  stop: async () => {
    clearInterval(keepAlive);
    await stopWhatsappWorker();
  },
});

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
