// The one normalization of a client person's email. Every place that decides which client account an email names, or keys
// anything by that account (the sign-in limits in app.ts), uses this function, so two spellings of one address are one account
// everywhere (docs/client-accounts.md).

export const CLIENT_ACCOUNT_EMAIL_MAX_CHARS = 254;

/** The email as stored: Unicode-normalized, trimmed, lower case. Null when it is not a plausible address of one person. */
export function normalizeClientEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.normalize("NFKC").trim().toLowerCase();
  if (email.length < 3 || email.length > CLIENT_ACCOUNT_EMAIL_MAX_CHARS) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069\s]/.test(email)) return null;
  // One «@», something before it, and a dot inside the domain with something on each side (what the table's check asks).
  const at = email.indexOf("@");
  if (at < 1 || at !== email.lastIndexOf("@")) return null;
  return email.slice(at + 2, -1).includes(".") ? email : null;
}
