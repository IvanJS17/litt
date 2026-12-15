// Next.js Node runtime. SENTRY_DSN is read at container start, not at build;
// without it the SDK is not started and nothing is sent.
import * as Sentry from "@sentry/nextjs";
import { serverSentryOptions } from "@/app/lib/errorReporting";

const options = serverSentryOptions("server", process.env);
if (options) Sentry.init(options);
