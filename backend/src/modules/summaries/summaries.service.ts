// Service facade for the summaries module (the «Resumen» tab of a document). Named re-exports only; code outside the
// module (the job registry, the app) imports from here.
export { getDocumentSummary, requestDocumentSummary, handleDocumentSummary, markDocumentSummaryFailed } from "./summaries.generate";
export { getDocumentSummaryPdf } from "./summaries.pdf";
export type { DocumentSummaryState, SummaryBlocked, SummaryContent, SummaryRecord, SummaryStatus } from "./summaries.shared";
