// backend/.env before anything else: configuration is read at import time, including NODE_ENV in lib/log.ts.
import "dotenv/config";
// Before anything can log: provider errors carry the prompt and the reply.
import "./logRedaction";
// Error reporting to LiTT's own Sentry project; a no-op without SENTRY_DSN. Before Express and http load.
import "./instrument";
import type { Server } from "node:http";
import { Worker as ThreadWorker } from "node:worker_threads";
import { largeFileClaimBuffer, releaseLargeClaimOfThread } from "./lib/extraction/largeFile";
import path from "node:path";
import { app } from "./app";
import { removeStaleExportDirectories } from "./application/exports/exportTempFiles";
import { enforceDocumentLifecycleMigration } from "./lib/dbq/lifecycleGuard";
import { removeLeftoverReaderScratch } from "./lib/extraction/readerUser";
import { manifestPublicKey } from "./lib/manifestSigning";
import { registerSmtpInvitationTransport } from "./lib/smtpTransport";
import {
  extractionLauncherWarnings,
  storagePublicEndpointWarnings,
  validateRuntimeConfiguration,
} from "./lib/runtimeConfig";
import {
  startAllWorkers,
  stopAllWorkers,
  WORKER_ROLES,
  type WorkerRole,
} from "./workerRuntime";
import { reportError } from "./lib/observability/report";
import { drainStdout } from "./lib/log";
import { flushToolActivity } from "./lib/toolActivity";
import { flushModelUsage } from "./lib/llm/usageRecorder";
import {
  closeHttpServer,
  createShutdown,
  failBoot,
  installUnexpectedErrorHandlers,
  listenOrFail,
} from "./lib/processLifecycle";

const PORT = process.env.PORT ?? 3001;
const HOST = process.env.HOST?.trim() || undefined;

// Surface a malformed MANIFEST_SIGNING_KEY at boot rather than when someone's
// first export fails. Unset is a valid choice and means manifests go out
// unsigned; malformed is a misconfiguration, so stop rather than serve a
// deployment whose exports will fail later.
//
// Runs inside main() and is awaited: a process that has already decided to
// exit must not bind the port or claim a job on its way out.
async function validateBootConfiguration(): Promise<void> {
  let stage = "runtime-config";
  try {
    validateRuntimeConfiguration();
    for (const warning of storagePublicEndpointWarnings()) {
      console.warn(`[storage] ${warning}`);
    }
    for (const warning of extractionLauncherWarnings()) {
      console.warn(`[extraction] ${warning}`);
    }
    stage = "manifest-key";
    const signingKey = manifestPublicKey();
    if (signingKey) {
      console.log(`Export manifests signed with key ${signingKey.key_id}`);
    }
    stage = "invitation-mail";
    // Invitations of a client's person go out from the system email account when its settings are all present.
    console.log(
      registerSmtpInvitationTransport()
        ? "[client-invitations] invitation email is on"
        : "[client-invitations] invitation email is off (LITT_SMTP_* not all set)",
    );
  } catch (err) {
    await failBoot(err, stage);
  }
}

/**
 * Where background work runs, relative to this API process:
 *   "thread" (default) — worker_threads in this process, one per worker role:
 *            queue workers and maintenance run off the main event loop, so a
 *            CPU-heavy job can never starve HTTP requests, and upload
 *            processing has a thread of its own, so a stuck job can never
 *            stop uploads. Zero deployment changes.
 *   "inline" — on the main thread (the historical behavior; escape hatch,
 *            e.g. if a platform disallows worker_threads).
 *   "none"  — not here at all: a standalone worker process (src/worker.ts)
 *            runs them — a separate container or machine on the same
 *            Postgres/Redis.
 */
const WORKERS_MODE = (() => {
  const raw = process.env.WORKERS_MODE;
  return raw === "inline" || raw === "none" ? raw : "thread";
})();

const workerThreads = new Map<WorkerRole, ThreadWorker>();
let shuttingDown = false;

function spawnWorkerThread(role: WorkerRole): void {
  // In dev (tsx) this file is .ts and the thread entry must be too, loaded
  // through tsx's CJS require hook; in prod both are compiled .js in dist.
  const isTs = __filename.endsWith(".ts");
  const entry = path.join(
    __dirname,
    isTs ? "workerThread.ts" : "workerThread.js",
  );
  // Compiled mode inherits the parent's flags, including --enable-source-maps.
  // Explicit process.execArgv would reject V8 flags such as --max-old-space-size.
  const workerThread = new ThreadWorker(entry, {
    ...(isTs ? { execArgv: ["--require", "tsx/cjs"] } : {}),
    // The threads share one claim: one large file at a time in the whole process.
    workerData: { role, largeFileClaim: largeFileClaimBuffer },
  });
  const threadId = workerThread.threadId;
  workerThreads.set(role, workerThread);
  workerThread.on("error", (err) => {
    // An uncaught throw inside the thread. The thread reports it with the real
    // stack and job context; what arrives here is a structured clone, so this
    // supervisor view is its own report entry ("a worker thread crashed", with
    // a count) rather than doubling every thread failure.
    reportError(err, {
      tags: { component: "worker-thread-supervisor", worker_role: role },
      fingerprint: ["worker-thread-supervisor-error"],
    });
    console.error(`[worker-thread:${role}] error`, err);
  });
  workerThread.on("exit", (code) => {
    releaseLargeClaimOfThread(threadId);
    if (workerThreads.get(role) === workerThread) workerThreads.delete(role);
    if (shuttingDown || code === 0) return;
    // A crashed worker thread must not silently kill all background
    // processing — respawn after a short pause. Durable state (db_jobs,
    // Redis) means nothing is lost across the gap.
    reportError(
      new Error(`Background worker thread exited with code ${code}`),
      {
        tags: { component: "worker-thread-supervisor", worker_role: role },
        extra: { exit_code: code },
        fingerprint: ["worker-thread-exit"],
      },
    );
    console.error(
      `[worker-thread:${role}] exited with code ${code}; respawning in 5s`,
    );
    setTimeout(() => spawnWorkerThread(role), 5_000).unref();
  });
}

/** Removes what a process that died mid-export left behind; never blocks start-up. */
async function sweepAbandonedExports(): Promise<void> {
  try {
    const removed = await removeStaleExportDirectories();
    if (removed.length) console.log(`[exports] removed ${removed.length} abandoned archive folder(s)`);
  } catch (error) {
    console.warn("[exports] could not clean up abandoned archive folders", error);
  }
}

let server: Server | null = null;

async function main(): Promise<void> {
  await validateBootConfiguration();
  // The scratch of jobs a stop or a restart interrupted belongs to the reader
  // user, which the API cannot remove directly: do it as the reader, before any job.
  await removeLeftoverReaderScratch();
  // Deploying this code against a database that has not run the
  // document-lifecycle migrations leaks storage silently and fails every
  // upload — see lifecycleGuard. The probe is AWAITED before the port is
  // bound and before any worker starts: a destructive request that arrives
  // while the check is still in flight would otherwise be served by code the
  // database cannot back. The guard exits the process when the migration is
  // provably absent and only warns when the answer is unavailable, so the
  // cost of gating is one round trip of boot latency, never a crash loop.
  await enforceDocumentLifecycleMigration();
  // Archives a process that died mid-export left in the temporary folder. Only
  // a process that runs background work builds exports.
  if (WORKERS_MODE !== "none") void sweepAbandonedExports();

  server = listenOrFail(
    app,
    PORT,
    () => {
      console.log(
        `Mike backend running on port ${PORT} (workers: ${WORKERS_MODE})`,
      );
      if (WORKERS_MODE === "thread") {
        for (const role of WORKER_ROLES) spawnWorkerThread(role);
      } else if (WORKERS_MODE === "inline") {
        startAllWorkers();
      }
      // WORKERS_MODE === "none": a standalone worker process owns background
      // work (node dist/worker.js).
    },
    undefined,
    HOST,
  );
}

void main();

// Graceful shutdown: on SIGTERM/SIGINT (orchestrator rollout, Ctrl-C), stop
// accepting new connections, let in-flight requests/streams drain, stop the
// background workers wherever they run, then exit 0. A hard timeout guards
// against a connection or job that never drains.
async function stopBackgroundWork(): Promise<void> {
  // In-flight turns have drained by now: log what they counted.
  flushToolActivity();
  if (WORKERS_MODE === "inline") {
    await stopAllWorkers();
    // Inline jobs make tool calls too; log what they counted while stopping.
    flushToolActivity();
    await flushModelUsage();
    await drainStdout();
    return;
  }
  // The model usage this process recorded; worker threads write their own.
  await flushModelUsage();
  await drainStdout();
  await Promise.all(
    [...workerThreads.values()].map(
      (thread) =>
        new Promise<void>((resolve) => {
          const timeout = setTimeout(() => resolve(), 10_000);
          timeout.unref();
          thread.once("exit", () => {
            clearTimeout(timeout);
            resolve();
          });
          thread.postMessage("shutdown");
        }),
    ),
  );
}

const shutdown = createShutdown({
  // Set before anything stops so the worker threads' exits are not respawned.
  onStart: () => {
    shuttingDown = true;
  },
  closeServer: () => closeHttpServer(server),
  stopBackgroundWork,
});

// An uncaught exception or unhandled rejection ends this process (non-zero) so
// its supervisor starts a fresh one; the wind-down below has a short deadline.
installUnexpectedErrorHandlers({
  stop: async () => {
    shuttingDown = true;
    await closeHttpServer(server);
    await stopBackgroundWork();
  },
});

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
