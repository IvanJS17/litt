import { decryptString, encryptString } from "../../lib/mcp/client";

/**
 * The mailbox's app password, encrypted at rest with the connectors' key
 * (AES-256-GCM) in three columns and never sent to the browser or written to a
 * log. `sealPassword` returns null when the encryption key is not configured:
 * the mailbox is then not saved, never saved in clear.
 */

export type SealedPassword = { password_encrypted: string; password_iv: string; password_tag: string };

export function sealPassword(password: string): SealedPassword | null {
  try {
    const sealed = encryptString(password);
    return { password_encrypted: sealed.encrypted, password_iv: sealed.iv, password_tag: sealed.tag };
  } catch {
    return null;
  }
}

export function openPassword(row: Partial<SealedPassword>): string | null {
  return decryptString(row.password_encrypted ?? null, row.password_iv ?? null, row.password_tag ?? null);
}
