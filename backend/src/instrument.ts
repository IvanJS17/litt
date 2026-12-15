// Sentry bootstrap. This file must be an early import of every backend
// entrypoint (src/index.ts, src/worker.ts, src/workerThread.ts,
// src/whatsapp.ts, one-shot jobs), right after the environment and the log
// redaction: the Node SDK hooks `http` and Express through OpenTelemetry at
// init time, and modules loaded before init are never instrumented.
//
// With no SENTRY_DSN this does nothing: nothing is initialised or sent.
// dotenv runs first so SENTRY_DSN can live in backend/.env like every other
// setting. The role tag tells an event which runtime it came from; it is
// derived from how this process was started so the entrypoints stay
// one-line importers (SENTRY_ROLE overrides it when needed).

import "dotenv/config";
import "./logRedaction";
import path from "node:path";
import { isMainThread } from "node:worker_threads";
import { initSentry, type SentryRole } from "./lib/observability/sentry";

function detectRole(): SentryRole {
  const override = process.env.SENTRY_ROLE;
  if (
    override === "api" ||
    override === "worker" ||
    override === "worker-thread" ||
    override === "job"
  ) {
    return override;
  }
  if (!isMainThread) return "worker-thread";
  const entry = path.basename(process.argv[1] ?? "");
  if (entry.startsWith("worker") || entry.startsWith("whatsapp")) return "worker";
  if (/^(?:syncWorkflows|backfillDocumentText|fillVersionSizes)\b/.test(entry)) return "job";
  return "api";
}

initSentry(detectRole());
