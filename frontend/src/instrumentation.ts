// Server-side Sentry bootstrap (Next.js instrumentation hook). Runs once per
// server runtime at boot; `onRequestError` reports errors thrown while
// rendering a route or running a route handler (the /api gateway). With no
// SENTRY_DSN the config files below start nothing and nothing is sent.
import * as Sentry from "@sentry/nextjs";

export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
        await import("../sentry.server.config");
    }
    if (process.env.NEXT_RUNTIME === "edge") {
        await import("../sentry.edge.config");
    }
}

export const onRequestError = Sentry.captureRequestError;
