// The CLIENT terms (docs/client-accounts.md): a version of their own, separate from the firm users' Terms
// (lib/legalVersion.ts). Legal has NOT delivered the text, so the version is «pending»: the mechanism ships, and
// nothing can expose client accounts while it is pending (the firm's switch refuses to turn ON, 409
// `client_terms_pending`, and no acceptance of «pending» is ever recorded). When legal delivers the text, the
// version is set here and the source of the text is added next to it. Every reader goes through
// `currentClientTermsVersion()`, so a test replaces the version in one place.

export const CLIENT_TERMS_PENDING = "pending";
/** The version in force. «pending» until legal delivers the text. */
export const CLIENT_TERMS_VERSION: string = CLIENT_TERMS_PENDING;
/** 409: the client terms are not written yet, so client accounts cannot be turned on. */
export const CLIENT_TERMS_PENDING_CODE = "client_terms_pending";
/** 403: the client's account has not accepted the CURRENT client terms; accept them to continue. */
export const CLIENT_TERMS_ACCEPTANCE_REQUIRED = "client_terms_acceptance_required";

let versionForTests: string | null = null;

/** For tests only (it throws in production): the version the code reads, or null to go back to the published one. */
export function setClientTermsVersionForTests(version: string | null): void {
  if (process.env.NODE_ENV === "production") throw new Error("The client terms version cannot be overridden in production");
  versionForTests = version;
}

export function currentClientTermsVersion(): string {
  return versionForTests ?? CLIENT_TERMS_VERSION;
}

/** True while legal has not delivered the client terms. */
export function clientTermsArePending(): boolean {
  return currentClientTermsVersion() === CLIENT_TERMS_PENDING;
}

/** The one question every client entry asks: has this account accepted the CURRENT client terms? */
export function hasAcceptedCurrentClientTerms(accepted: readonly string[]): boolean {
  const current = currentClientTermsVersion();
  return current !== CLIENT_TERMS_PENDING && accepted.includes(current);
}

/** What the client's own MCP answers to a call that needs the client terms while the account has not accepted the CURRENT ones (C7-6). */
export const CLIENT_TERMS_ACCEPTANCE_REQUIRED_MCP_MESSAGE =
  "Accept the current LiTT terms in your client portal before using this connection.";
