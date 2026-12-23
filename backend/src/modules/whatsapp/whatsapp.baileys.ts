/**
 * The one file that uses the WhatsApp library (Baileys, a WhatsApp Web linked
 * device). Everything else in the module talks to `WaTransport`, so tests use a
 * fake and never reach WhatsApp.
 *
 * What it does about privacy, by construction:
 *  - no history is asked for or kept: `syncFullHistory` is off, every history
 *    notification is refused, and the history events are not subscribed to;
 *  - the library's own log is silent (it can carry message text and the code);
 *  - nothing is sent but the two things the group door asks for: Donna's reply to a message that
 *    mentions her or replies to her, in a group whose matter has turned that on (whatsapp.door.ts), and the answer a lawyer
 *    approved, to the group the question came from (whatsapp.answers.ts).
 *    No read receipts, `markOnlineOnConnect` off so the phone keeps its own notifications.
 *
 * The saved session (credentials and signal keys, the account itself) is one JSON
 * text; it goes to the caller through `persist` and is stored encrypted there.
 */

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isLargeFile } from "../../lib/extraction/largeFile";
import type { LocalFile } from "../../lib/localFile";
import type { WaGroupInfo, WaHandlers, WaSocket, WaTransport } from "./whatsapp.shared";

import type { AuthenticationCreds, AuthenticationState } from "baileys" with { "resolution-mode": "import" };

type Baileys = typeof import("baileys", { with: { "resolution-mode": "import" } });
type Socket = ReturnType<Baileys["makeWASocket"]>;
type Creds = AuthenticationCreds;
type Keys = Record<string, Record<string, unknown>>;

/** The library's settings that decide what it asks WhatsApp for. Tested: none of these may change quietly. */
export const PRIVACY_SETTINGS = {
  syncFullHistory: false,
  shouldSyncHistoryMessage: () => false,
  markOnlineOnConnect: false,
  generateHighQualityLinkPreview: false,
  browser: ["LiTT", "Chrome", "1.0.0"] as [string, string, string],
  getMessage: async () => undefined,
} as const;

/** A logger that writes nothing: the library's own log can carry message text. */
const silentLogger = {
  level: "silent",
  child() {
    return silentLogger;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
};

/** How long after the last change the signal keys are saved (the credentials are saved at once). */
const KEYS_SAVE_DELAY_MS = 500;
/** How long the groups wait for more changes before they are read again. */
const GROUPS_REFRESH_DELAY_MS = 3_000;

/** A WhatsApp id without its device part, for comparing two ids of the same account. */
function userOf(jid: string | undefined | null): string {
  return (jid ?? "").replace(/:\d+(?=@)/, "");
}

function statusCodeOf(error: unknown): number | null {
  const code = (error as { output?: { statusCode?: unknown } } | undefined)?.output?.statusCode;
  return typeof code === "number" ? code : null;
}

export function createBaileysTransport(): WaTransport {
  return {
    async open({ auth, persist, handlers }) {
      // The library is ESM; loaded only here, so the API process never loads it.
      const baileys = await import("baileys");
      return connect(baileys, auth, persist, handlers);
    },
  };
}

/**
 * The file of a document message, only up to `maxBytes`; null when it cannot be had. Called only for an assigned group.
 * The library's decrypting stream goes to disk, so a large file is never held in memory: up to LARGE_FILE_BYTES it
 * comes back as bytes, above that as the file itself. The stream errors at its end when the file was tampered with.
 */
async function downloadDocument(baileys: Baileys, sock: Socket, message: Parameters<Baileys["downloadMediaMessage"]>[0], maxBytes: number): Promise<Buffer | LocalFile | null> {
  const declared = Number((message.message?.documentMessage ?? message.message?.documentWithCaptionMessage?.message?.documentMessage)?.fileLength ?? 0);
  if (declared > maxBytes) return null;
  const stream = await baileys.downloadMediaMessage(message, "stream", {}, { logger: silentLogger as never, reuploadRequest: sock.updateMediaMessage });
  const directory = await mkdtemp(join(tmpdir(), "litt-wa-media-"));
  const discard = () => rm(directory, { recursive: true, force: true }).catch(() => {});
  const path = join(directory, "media");
  const hash = createHash("sha256");
  let size = 0;
  let kept = false;
  try {
    // The declared size is the sender's word: the bytes are counted as they arrive.
    await pipeline(
      stream,
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.byteLength;
          if (size > maxBytes) return callback(new FileTooLarge());
          hash.update(chunk);
          callback(null, chunk);
        },
      }),
      createWriteStream(path, { flags: "wx", mode: 0o600 }),
    );
    if (!isLargeFile(size)) return await readFile(path);
    kept = true;
    return { path, size, sha256: hash.digest("hex"), discard };
  } catch (error) {
    if (error instanceof FileTooLarge) return null;
    throw error;
  } finally {
    if (!kept) await discard();
  }
}

class FileTooLarge extends Error {}

async function connect(
  baileys: Baileys,
  authText: string | null,
  persist: (auth: string) => Promise<void>,
  handlers: WaHandlers,
): Promise<WaSocket> {
  const { BufferJSON, initAuthCreds, proto } = baileys;
  const saved = authText ? (JSON.parse(authText, BufferJSON.reviver) as { creds?: Creds; keys?: Keys }) : null;
  const creds: Creds = saved?.creds ?? initAuthCreds();
  const keys: Keys = saved?.keys ?? {};

  let closed = false;
  let saving: Promise<void> = Promise.resolve();
  let keysTimer: ReturnType<typeof setTimeout> | null = null;
  const save = (): Promise<void> => {
    saving = saving.then(() => persist(JSON.stringify({ creds, keys }, BufferJSON.replacer)));
    return saving.catch(() => {});
  };

  const state = {
    creds,
    keys: {
      get: async (type: string, ids: string[]) => {
        const data: Record<string, unknown> = {};
        for (const id of ids) {
          let value = keys[type]?.[id] ?? null;
          if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value as object);
          data[id] = value;
        }
        return data;
      },
      set: async (data: Record<string, Record<string, unknown> | undefined>) => {
        for (const type of Object.keys(data)) {
          const bucket = (keys[type] ??= {});
          for (const [id, value] of Object.entries(data[type] ?? {})) {
            if (value) bucket[id] = value;
            else delete bucket[id];
          }
        }
        if (keysTimer) clearTimeout(keysTimer);
        keysTimer = setTimeout(() => void save(), KEYS_SAVE_DELAY_MS);
        keysTimer.unref?.();
      },
    },
  };

  const sock: Socket = baileys.makeWASocket({
    ...PRIVACY_SETTINGS,
    auth: state as unknown as AuthenticationState,
    logger: silentLogger as never,
  });

  const readGroups = async (): Promise<WaGroupInfo[]> => {
    const all = await sock.groupFetchAllParticipating();
    return Object.values(all).map((group) => ({
      jid: group.id,
      subject: group.subject ?? "",
      participantCount: group.size ?? group.participants?.length ?? 0,
    }));
  };

  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const refreshGroups = () => {
    if (refreshTimer || closed) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (closed) return;
      readGroups().then((groups) => !closed && handlers.onGroups(groups), () => {});
    }, GROUPS_REFRESH_DELAY_MS);
    refreshTimer.unref?.();
  };

  const isMe = (jid: string | undefined | null) => {
    const wanted = userOf(jid);
    return wanted !== "" && (wanted === userOf(sock.user?.id) || wanted === userOf((sock.user as { lid?: string } | undefined)?.lid));
  };

  sock.ev.on("creds.update", (update) => {
    if (closed) return;
    Object.assign(creds, update);
    void save();
  });

  sock.ev.on("connection.update", (update) => {
    if (closed) return;
    if (update.qr) handlers.onConnection({ kind: "qr", qr: update.qr });
    if (update.connection === "open") handlers.onConnection({ kind: "open", accountJid: sock.user?.id ?? null });
    if (update.connection === "close") handlers.onConnection({ kind: "close", statusCode: statusCodeOf(update.lastDisconnect?.error) });
  });

  // Only live messages. History (`messaging-history.set`) and everything else are not subscribed to.
  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (closed || type !== "notify") return;
    for (const message of messages) {
      const chatJid = message.key?.remoteJid;
      if (!chatJid) continue;
      handlers.onMessage({
        chatJid,
        fromMe: message.key.fromMe === true,
        raw: message,
        download: (maxBytes) => downloadDocument(baileys, sock, message, maxBytes),
        door: {
          // Read when the message arrives: the account's own ids (a phone-number id and a LID id) are known once it is connected.
          ownIds: [userOf(sock.user?.id), userOf((sock.user as { lid?: string } | undefined)?.lid)].filter((id) => id !== ""),
          resolvePn: async (lid) => {
            const pn = await sock.signalRepository.lidMapping.getPNForLID(lid);
            return pn ?? null;
          },
          // Text only, quoting the client's message; nobody is tagged.
          reply: async (text) => (await sock.sendMessage(chatJid, { text }, { quoted: message }))?.key?.id ?? null,
        },
      });
    }
  });

  sock.ev.on("groups.upsert", () => refreshGroups());
  sock.ev.on("groups.update", () => refreshGroups());
  sock.ev.on("group-participants.update", ({ id, participants, action }) => {
    if (closed) return;
    const me = participants.some((participant) => isMe(participant.id) || isMe((participant as { phoneNumber?: string }).phoneNumber));
    if (action === "remove" && me) handlers.onGroupRemoved(id);
    else refreshGroups();
  });

  const finish = async () => {
    closed = true;
    if (keysTimer) clearTimeout(keysTimer);
    if (refreshTimer) clearTimeout(refreshTimer);
    keysTimer = refreshTimer = null;
  };

  return {
    fetchGroups: readGroups,
    // The client's message is quoted by its id and its words (never by a number): text only, nobody is tagged.
    async sendQuotedText(groupJid, text, quoted) {
      const sent = await sock.sendMessage(
        groupJid,
        { text },
        { quoted: { key: { remoteJid: groupJid, id: quoted.id, fromMe: false }, message: { conversation: quoted.text } } as never },
      );
      return sent?.key?.id ?? null;
    },
    async logout() {
      await finish();
      await sock.logout();
    },
    async close() {
      await finish();
      // The keys the library changed last are saved before the connection ends.
      await save();
      sock.end(undefined);
    },
  };
}
