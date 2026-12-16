// Public surface of @mike/client: the client-side behavior the web app and the
// Word add-in share that has nothing to do with rendering. Consumers import
// from "@mike/client" only; a file in this directory that is not re-exported
// here is internal to the package.
//
// Everything here is framework-free: no React (type-only imports excepted),
// no DOM at module scope, no application imports. Playwright loads this
// package directly in Node for the add-in's end-to-end tests.

// The interface locale of plain-function text (errors, toast labels)
export * from "./locale";

// Failure classification and presentation
export * from "./trainingKind";
export * from "./trainingFindings";
export * from "./userError";
export * from "./toastStore";
export * from "./errorNotifier";
export * from "./reportedUpstream";

// Model catalog shared by both pickers
export * from "./modelCatalog";
export * from "./workspaceKeys";
export * from "./citationsRecorded";

// Display names of starter skills and catalog practice/jurisdiction values
export * from "./skillDisplay";

// Uploads
export * from "./uploadSessionClient";
export * from "./documentUploadTypes";
export * from "./settleWithConcurrency";
export * from "./secureUuid";

// The mark a stopped answer carries
export * from "./stoppedEvent";

// Response excerpts (quote-and-annotate wire format)
export * from "./messageExcerpts";

// The profile's dark theme on the document root
export * from "./theme";

// Active workspace: remembering, falling back and switching
export * from "./workspaceSelection";

// AGPL-3.0 §13 source link: the commit a build embeds and the URL of its
// tree. Plain ESM so the build configs can import the same file.
export * from "./sourceCommit.mjs";
export * from "./requestLimits";

// Error reports to LiTT's own Sentry project: the allowlist every report is
// built from, the transport boundary that rebuilds each event from it, the
// daily budget and the settings both clients share. Off without a DSN.
export {
  diagnosticErrorTags,
  diagnosticRoute,
  diagnosticTags,
  isDiagnosticLabel,
} from "./diagnostics";
export * from "./sentryPrivacy";
export * from "./sentryVolume";
export * from "./sentryConfig";
