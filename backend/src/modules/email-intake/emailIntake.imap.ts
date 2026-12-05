/**
 * The real mailbox boundary of the email intake: IMAP through `imapflow`.
 *
 * - Encryption is never optional: implicit TLS, or STARTTLS that must succeed
 *   (imapflow's `doSTARTTLS: true` fails the connection when the server does
 *   not offer it). Certificates are always verified.
 * - The host is a name a person typed, so it is resolved here and refused when
 *   it points at a private, loopback or metadata address; the connection goes
 *   to the address that was checked (the name is only used to verify the
 *   certificate), so the answer cannot change between the check and the use.
 * - Only the inbox is read, and it is opened read-only: nothing is marked, moved or deleted.
 * - The poll reads headers only. A message's source is downloaded one at a
 *   time, after its size is known, and never beyond the limit asked.
 */

import dns from "node:dns/promises";
import { ImapFlow } from "imapflow";
import { isBlockedIp } from "../../lib/privateIp";
import { cleanText, clip, parseHeaderBlock } from "./emailIntake.headers";
import {
  MailboxError,
  MAILBOX_FOLDER,
  type MailboxCredentials,
  type MailboxPort,
  type NewMessage,
  type PollResult,
} from "./emailIntake.shared";

/** The host points at an address LiTT never connects to. */
export class BlockedHostError extends Error {
  constructor() {
    super("email_intake_host_blocked");
    this.name = "BlockedHostError";
  }
}

const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 } as const;
type StructureNode = {
  disposition?: string;
  parameters?: Record<string, string>;
  dispositionParameters?: Record<string, string>;
  childNodes?: StructureNode[];
};

/** The file names of a message's attachments from its structure (no body is read): at most 10, each cut. */
export function attachmentNames(node: StructureNode | undefined, found: string[] = []): string[] {
  if (!node || found.length >= 10) return found;
  const name = node.dispositionParameters?.filename ?? node.parameters?.name;
  if (typeof name === "string" && name.trim() !== "") found.push(clip(cleanText(name).trim(), 120));
  for (const child of node.childNodes ?? []) attachmentNames(child, found);
  return found.slice(0, 10);
}

const HEADER_NAMES = ["message-id", "authentication-results", "auto-submitted", "x-auto-submitted", "x-autoreply", "x-autorespond", "list-id", "precedence"];

/** Resolves the host and refuses it when any address it points at is not public. */
export async function resolvePublicAddress(
  host: string,
  lookup: typeof dns.lookup = dns.lookup,
): Promise<string> {
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch (error) {
    throw new MailboxError("connect", { cause: error });
  }
  if (addresses.length === 0) throw new MailboxError("connect");
  if (addresses.some((entry) => isBlockedIp(entry.address))) throw new BlockedHostError();
  return addresses[0]!.address;
}

/** What went wrong, as a code a person can act on. */
export function classifyImapError(error: unknown): MailboxError {
  if (error instanceof MailboxError) return error;
  const record = (error ?? {}) as { code?: unknown; authenticationFailed?: unknown; responseText?: unknown; message?: unknown };
  // Text from the server is cut before it is scanned.
  const code = typeof record.code === "string" ? record.code.slice(0, 80) : "";
  const response = String(record.responseText ?? "").slice(0, 300);
  const message = String(record.message ?? "").slice(0, 300);
  if (record.authenticationFailed === true || /^(AUTH|AuthenticationFailure)/i.test(code) || /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed/i.test(response))
    return new MailboxError("auth", { cause: error });
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME_MISMATCH|DEPTH_ZERO/i.test(code) || /certificate|tls|ssl/i.test(message))
    return new MailboxError("tls", { cause: error });
  if (/NONEXISTENT|TRYCREATE|Mailbox doesn't exist|does not exist|NoMailbox/i.test(`${code} ${response} ${message}`))
    return new MailboxError("folder", { cause: error });
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|Timeout|timed out|Connection not available|Socket/i.test(`${code} ${message}`))
    return new MailboxError("connect", { cause: error });
  return new MailboxError("other", { cause: error });
}

async function withClient<T>(
  credentials: MailboxCredentials,
  work: (client: ImapFlow) => Promise<T>,
): Promise<T> {
  const address = await resolvePublicAddress(credentials.host);
  const client = new ImapFlow({
    host: address,
    servername: credentials.host,
    port: credentials.port,
    secure: credentials.security === "tls",
    doSTARTTLS: credentials.security === "starttls" ? true : undefined,
    auth: { user: credentials.username, pass: credentials.password },
    tls: { servername: credentials.host, rejectUnauthorized: true, minVersion: "TLSv1.2" },
    logger: false,
    emitLogs: false,
    disableAutoIdle: true,
    clientInfo: { name: "LiTT" },
    ...TIMEOUTS,
  });
  // A late socket error must not take the process down.
  client.on("error", () => undefined);
  try {
    await client.connect();
    return await work(client);
  } catch (error) {
    throw classifyImapError(error);
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

const toNumber = (value: bigint | number): number => Number(value);

export const imapMailbox: MailboxPort = {
  async probe(credentials) {
    return withClient(credentials, async (client) => {
      const lock = await client.getMailboxLock(MAILBOX_FOLDER, { readOnly: true });
      lock.release();
    });
  },

  async poll(credentials, state): Promise<PollResult> {
    return withClient(credentials, async (client) => {
      const lock = await client.getMailboxLock(MAILBOX_FOLDER, { readOnly: true });
      try {
        const mailbox = client.mailbox;
        if (!mailbox) throw new MailboxError("folder");
        const uidValidity = toNumber(mailbox.uidValidity);
        const newest = Math.max(0, mailbox.uidNext - 1);
        // The first poll of a folder (or of a folder that was rebuilt) only
        // marks where "new" starts: mail that was already there is never read.
        if (state.lastUid === null || state.uidValidity !== uidValidity)
          return { uidValidity, baseline: newest, messages: [], highestUid: newest };
        if (newest <= state.lastUid) return { uidValidity, baseline: null, messages: [], highestUid: state.lastUid };

        const messages: NewMessage[] = [];
        let highestUid = state.lastUid;
        for await (const message of client.fetch(
          `${state.lastUid + 1}:${newest}`,
          { uid: true, envelope: true, internalDate: true, size: true, bodyStructure: true, headers: HEADER_NAMES },
          { uid: true },
        )) {
          if (message.uid <= state.lastUid) continue;
          if (messages.length >= state.limit) break;
          const received = message.internalDate ? new Date(message.internalDate) : new Date();
          const from = message.envelope?.from?.[0]?.address ?? null;
          messages.push({
            uid: message.uid,
            messageId: message.envelope?.messageId ?? null,
            from,
            subject: message.envelope?.subject ?? null,
            receivedAt: Number.isNaN(received.getTime()) ? new Date() : received,
            size: typeof message.size === "number" ? message.size : null,
            attachmentNames: attachmentNames(message.bodyStructure as StructureNode | undefined),
            headers: message.headers ? parseHeaderBlock(message.headers) : [],
          });
          highestUid = Math.max(highestUid, message.uid);
        }
        return { uidValidity, baseline: null, messages, highestUid };
      } finally {
        lock.release();
      }
    });
  },

  async fetchSource(credentials, message, maxBytes) {
    return withClient(credentials, async (client) => {
      const lock = await client.getMailboxLock(MAILBOX_FOLDER, { readOnly: true });
      try {
        if (!client.mailbox || toNumber(client.mailbox.uidValidity) !== message.uidValidity) return null;
        const head = await client.fetchOne(String(message.uid), { uid: true, size: true }, { uid: true });
        if (!head) return null;
        if (typeof head.size === "number" && head.size > maxBytes) return { tooLarge: true as const };
        const download = await client.download(String(message.uid), undefined, { uid: true, maxBytes });
        if (!download.content) return null;
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of download.content) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buffer.length;
          if (total > maxBytes) {
            download.content.destroy();
            return { tooLarge: true as const };
          }
          chunks.push(buffer);
        }
        return { source: Buffer.concat(chunks, total) };
      } finally {
        lock.release();
      }
    });
  },
};
