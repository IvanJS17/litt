// Standalone worker entrypoint — run background workers as their own
// process, container, or machine:
//
//   node dist/worker.js            (prod)
//   npx tsx src/worker.ts          (dev)
//
// Pair it with WORKERS_MODE=none on the API process so work runs exactly
// once. Scale-out is safe by construction: BullMQ partitions work per
// connection, and the DB queue's claim is FOR UPDATE SKIP LOCKED — N worker
// processes divide the jobs, never duplicate them.

// Load backend/.env before anything reads process.env, exactly like the API
// entrypoint does (app.ts's first import). Without this, `node dist/worker.js`
// on a bare-metal install — where configuration lives in .env, not in a
// container's environment block — dies at boot on the Supabase client's
// "SUPABASE_URL and SUPABASE_SECRET_KEY must be set" check. Compose deployments
// never noticed because compose injects real environment variables.
import "dotenv/config";
// The environment first (lib/log.ts reads NODE_ENV when imported), then, before anything can log: provider errors carry the prompt and the reply.
import "./logRedaction";
import "./instrument";

import { enforceDocumentLifecycleMigration } from "./lib/dbq/lifecycleGuard";
import { removeLeftoverReaderScratch } from "./lib/extraction/readerUser";
import { failBoot, installUnexpectedErrorHandlers, unexpectedErrorSeen } from "./lib/processLifecycle";
import { assertReaderUserForProduction, extractionLauncherWarnings } from "./lib/runtimeConfig";
import { removeStaleExportDirectories } from "./application/exports/exportTempFiles";
import { startAllWorkers, stopAllWorkers } from "./workerRuntime";
import { drainStdout } from "./lib/log";
import { flushToolActivity } from "./lib/toolActivity";
import { flushModelUsage } from "./lib/llm/usageRecorder";

// A worker against an unmigrated database cannot run the cleanup kind at all,
// so it would fail every row it claims. Say so once, loudly, and stop — and
// only start claiming rows once the answer is in, so no job is touched by a
// worker the database cannot back.
async function main(): Promise<void> {
  // The same start-up check as the API's: in production the document readers
  // must be able to run as their own user, not as this process's.
  try {
    assertReaderUserForProduction();
  } catch (err) {
    await failBoot(err, "runtime-config");
    return;
  }
  // Extraction jobs run the parser here when the API runs WORKERS_MODE=none.
  for (const warning of extractionLauncherWarnings()) {
    console.warn(`[extraction] ${warning}`);
  }
  await removeLeftoverReaderScratch();
  await enforceDocumentLifecycleMigration();
  // Archives a process that died mid-export left in the temporary folder.
  await removeStaleExportDirectories().catch((error) =>
    console.warn("[exports] could not clean up abandoned archive folders", error),
  );
  startAllWorkers(undefined, { apiInProcess: false });
  console.log("Mike worker process running");
}

void main();

// KEEPALIVE. Everything startAllWorkers() creates is deliberately unref'd —
// it has to be, because the same code runs inside the API process and its
// timers must not stop that process from exiting. In the Redis topology the
// BullMQ workers' open sockets happen to hold the loop, which hides this; in
// Postgres mode (the default) nothing does, and `node dist/worker.js` starts
// the runner, logs that it is running, and exits within half a second.
// `process.on("SIGTERM")` does not keep the loop alive — signal handlers are
// not handles — so the entrypoint needs one ref'd handle of its own. This is
// it, and it is cleared on shutdown so the process can still exit promptly.
const keepAlive = setInterval(() => {}, 60_000);

let shuttingDown = false;
async function shutdown(signal: string) {
    // After an unexpected error the exit is the error's: exit code 1.
    if (shuttingDown || unexpectedErrorSeen()) return;
    shuttingDown = true;
    console.log(`Worker shutting down gracefully (${signal})`);
    clearInterval(keepAlive);
    const forceExit = setTimeout(() => {
        console.error("Worker graceful shutdown timed out — forcing exit");
        process.exit(1);
    }, 15_000);
    forceExit.unref();
    try {
        await stopAllWorkers();
        flushToolActivity();
        await flushModelUsage();
        await drainStdout();
        process.exit(unexpectedErrorSeen() ? 1 : 0);
    } catch (err) {
        console.error("Error during worker shutdown", err);
        process.exit(1);
    }
}

// An uncaught exception or unhandled rejection ends this process (non-zero) so
// its supervisor starts a fresh one; the wind-down has a short deadline.
installUnexpectedErrorHandlers({
    stop: async () => {
        clearInterval(keepAlive);
        await stopAllWorkers();
    },
});

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
