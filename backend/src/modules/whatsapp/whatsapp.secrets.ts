import { decryptString, encryptString } from "../../lib/mcp/client";

/**
 * Text the link keeps in the database (the saved WhatsApp session, the pairing
 * code), encrypted at rest with the connectors' key (AES-256-GCM) in three
 * columns, never sent to the browser or written to a log. `seal` returns null
 * when the key is not configured: nothing is then saved, never saved in clear.
 */

export type Sealed = { encrypted: string; iv: string; tag: string };

export function seal(text: string): Sealed | null {
  try {
    return encryptString(text);
  } catch {
    return null;
  }
}

export function open(parts: { encrypted: string | null; iv: string | null; tag: string | null }): string | null {
  return decryptString(parts.encrypted, parts.iv, parts.tag);
}
