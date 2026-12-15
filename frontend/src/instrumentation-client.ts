// Browser-side Sentry bootstrap. Next.js loads this file before any page
// code runs, so errors thrown during hydration are already covered. The
// NEXT_PUBLIC_* and LITT_SOURCE_COMMIT references must stay literal: Next
// inlines them at build time. Without NEXT_PUBLIC_SENTRY_DSN in the build the
// SDK is not started and nothing leaves the browser; with it, the page's
// Content-Security-Policy lets the browser reach only the DSN's own origin.
import * as Sentry from "@sentry/nextjs";
import { browserSentryOptions } from "@/app/lib/errorReporting";

const options = browserSentryOptions({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    commit: process.env.LITT_SOURCE_COMMIT,
    tracesSampleRate: process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
    nodeEnv: process.env.NODE_ENV,
});
if (options) Sentry.init(options);

// Lets Sentry attribute an error to the client-side navigation it happened in.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
