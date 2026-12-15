// Next.js edge runtime (middleware/proxy, if any is ever added). Same rule as
// the Node runtime: no SENTRY_DSN, no SDK.
import * as Sentry from "@sentry/nextjs";
import { serverSentryOptions } from "@/app/lib/errorReporting";

const options = serverSentryOptions("edge", process.env);
if (options) Sentry.init(options);
