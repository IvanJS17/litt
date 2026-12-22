import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real library is never loaded: a fake stands in for it, so no test reaches WhatsApp.
const h = vi.hoisted(() => ({ config: null as null | Record<string, unknown>, sock: null as null | Record<string, unknown>, imported: 0 }));
vi.mock("baileys", () => {
  h.imported += 1;
  const makeWASocket = (config: Record<string, unknown>) => {
    const ev = new EventEmitter() as EventEmitter & { on: EventEmitter["on"] };
    const sock = {
      ev,
      config,
      user: { id: "5215512345678:3@s.whatsapp.net", lid: "99887766:3@lid" },
      ended: 0,
      loggedOut: 0,
      sent: [] as { jid: string; content: unknown; options: unknown }[],
      sendFails: false,
      async sendMessage(jid: string, content: unknown, options: unknown) {
        if (sock.sendFails) throw new Error("not sent");
        sock.sent.push({ jid, content, options });
        return { key: { id: "SENT1" } };
      },
      signalRepository: {
        lidMapping: { getPNForLID: async (lid: string) => (lid === "555@lid" ? "5215500000001:7@s.whatsapp.net" : null) },
      },
      end() {
        sock.ended += 1;
      },
      async logout() {
        sock.loggedOut += 1;
      },
      async groupFetchAllParticipating() {
        return { "1@g.us": { id: "1@g.us", subject: "Acme", size: 4, participants: [{ id: "a" }, { id: "b" }] } };
      },
    };
    h.config = config;
    h.sock = sock;
    return sock;
  };
  return {
    makeWASocket,
    default: makeWASocket,
    // The media of a message as the library streams it: `message.pieces` MiB of zeros.
    downloadMediaMessage: async (message: { pieces: number }, type: string) => {
      if (type !== "stream") throw new Error("the media is streamed, never buffered whole");
      return Readable.from(Array.from({ length: message.pieces }, () => Buffer.alloc(1024 * 1024)));
    },
    BufferJSON: { replacer: (_k: string, v: unknown) => v, reviver: (_k: string, v: unknown) => v },
    initAuthCreds: () => ({ registrationId: 7, noiseKey: { public: "n" } }),
    proto: { Message: { AppStateSyncKeyData: { fromObject: (value: unknown) => ({ revived: value }) } } },
  };
});

import { PRIVACY_SETTINGS, createBaileysTransport } from "../whatsapp.baileys";
import type { WaHandlers } from "../whatsapp.shared";

const sock = () =>
  h.sock as unknown as EventEmitter & { ev: EventEmitter; ended: number; loggedOut: number; config: Record<string, unknown>; sent: { jid: string; content: unknown; options: unknown }[]; sendFails: boolean };
const handlers = () => ({
  onConnection: vi.fn(),
  onMessage: vi.fn(),
  onGroups: vi.fn(),
  onGroupRemoved: vi.fn(),
}) satisfies WaHandlers;

beforeEach(() => {
  vi.useRealTimers();
  h.config = null;
  h.sock = null;
});

describe("the WhatsApp library, as LiTT uses it", () => {
  it("asks for no history and sends nothing by itself", async () => {
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: handlers() });
    expect(h.config).toMatchObject({ syncFullHistory: false, markOnlineOnConnect: false, generateHighQualityLinkPreview: false });
    expect((h.config!.shouldSyncHistoryMessage as () => boolean)()).toBe(false);
    expect(await (h.config!.getMessage as () => Promise<unknown>)()).toBeUndefined();
    expect(PRIVACY_SETTINGS.syncFullHistory).toBe(false);
    // Its own log is silent: it could carry message text and the pairing code.
    const logger = h.config!.logger as { level: string; info: (x: unknown) => void };
    expect(logger.level).toBe("silent");
  });

  it("does not subscribe to history or to anything else that carries other chats", async () => {
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: handlers() });
    const events = sock().ev.eventNames().map(String).sort();
    expect(events).toEqual(["connection.update", "creds.update", "group-participants.update", "groups.update", "groups.upsert", "messages.upsert"]);
    // The source says the same: no history, chats, contacts or status events.
    const source = readFileSync(join(__dirname, "../whatsapp.baileys.ts"), "utf8");
    expect(source).not.toMatch(/ev\.on\(\s*["'](messaging-history\.set|chats\.|contacts\.|presence|call)/);
  });

  it("reports the code, the connection and why it closed, without WhatsApp's words", async () => {
    const seen = handlers();
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: seen });
    sock().ev.emit("connection.update", { qr: "2@code" });
    sock().ev.emit("connection.update", { connection: "open" });
    sock().ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 }, message: "a sentence from WhatsApp" } } });
    sock().ev.emit("connection.update", { connection: "close", lastDisconnect: { error: new Error("no code") } });
    expect(seen.onConnection.mock.calls.map((call) => call[0])).toEqual([
      { kind: "qr", qr: "2@code" },
      { kind: "open", accountJid: "5215512345678:3@s.whatsapp.net" },
      { kind: "close", statusCode: 401 },
      { kind: "close", statusCode: null },
    ]);
  });

  it("hands over only the chat and who sent it, and only live messages", async () => {
    const seen = handlers();
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: seen });
    const live = { key: { remoteJid: "1@g.us", fromMe: false }, message: { conversation: "hola" } };
    sock().ev.emit("messages.upsert", { type: "notify", messages: [live, { key: {} }] });
    sock().ev.emit("messages.upsert", { type: "append", messages: [live] });
    expect(seen.onMessage).toHaveBeenCalledTimes(1);
    expect(seen.onMessage).toHaveBeenCalledWith({ chatJid: "1@g.us", fromMe: false, raw: live, download: expect.any(Function), door: expect.any(Object) });
  });

  it("streams a file: a large one stays on disk, and one that sends more than the limit is not kept", async () => {
    const seen = handlers();
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: seen });
    const ask = (pieces: number, maxBytes: number) => {
      // The declared size is small on purpose: the arriving bytes are what counts.
      sock().ev.emit("messages.upsert", { type: "notify", messages: [{ key: { remoteJid: "1@g.us" }, message: { documentMessage: { fileLength: 1 } }, pieces }] });
      return (seen.onMessage.mock.calls.at(-1)![0] as import("../whatsapp.shared").WaIncoming).download!(maxBytes);
    };
    expect(await ask(1, 2 * 1024 * 1024)).toHaveLength(1024 * 1024);
    expect(await ask(3, 2 * 1024 * 1024)).toBeNull();
    const large = (await ask(26, 200 * 1024 * 1024)) as import("../../../lib/localFile").LocalFile;
    expect(large.size).toBe(26 * 1024 * 1024);
    expect(existsSync(large.path)).toBe(true);
    await large.discard();
    expect(existsSync(large.path)).toBe(false);
  });

  it("gives the group door only what it needs: the account's own ids, the LID mapping, and a text reply that quotes the message", async () => {
    const seen = handlers();
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: seen });
    const live = { key: { remoteJid: "1@g.us", id: "Q1", fromMe: false, participant: "555@lid" }, message: { conversation: "hola" } };
    sock().ev.emit("messages.upsert", { type: "notify", messages: [live] });
    const { door } = seen.onMessage.mock.calls[0]![0] as { door: import("../whatsapp.shared").WaDoorTools };
    // The device part is gone: a mention of the account matches whichever device it names.
    expect(door.ownIds).toEqual(["5215512345678@s.whatsapp.net", "99887766@lid"]);
    expect(await door.resolvePn("555@lid")).toBe("5215500000001:7@s.whatsapp.net");
    expect(await door.resolvePn("unknown@lid")).toBeNull();
    expect(await door.reply("Respuesta")).toBe("SENT1");
    // Text only, quoting the very message, tagging nobody.
    expect(sock().sent).toEqual([{ jid: "1@g.us", content: { text: "Respuesta" }, options: { quoted: live } }]);
    sock().sendFails = true;
    await expect(door.reply("otra")).rejects.toThrow();
  });

  it("saves the session as one text: the credentials at once, the keys a moment after the last change; and restores it", async () => {
    vi.useFakeTimers();
    const saved: string[] = [];
    const first = await createBaileysTransport().open({ auth: null, persist: async (text) => void saved.push(text), handlers: handlers() });
    sock().ev.emit("creds.update", { me: { id: "5215512345678:3@s.whatsapp.net" } });
    await vi.advanceTimersByTimeAsync(0);
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0]!).creds).toMatchObject({ registrationId: 7, me: { id: "5215512345678:3@s.whatsapp.net" } });

    const keys = (h.config!.auth as { keys: { set: (data: unknown) => Promise<void>; get: (type: string, ids: string[]) => Promise<unknown> } }).keys;
    await keys.set({ session: { "a.0": "SESSION-A" } });
    await keys.set({ session: { "b.0": "SESSION-B" } });
    expect(saved).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(saved).toHaveLength(2);
    expect(JSON.parse(saved[1]!).keys).toEqual({ session: { "a.0": "SESSION-A", "b.0": "SESSION-B" } });
    await keys.set({ session: { "a.0": null } });
    await first.close();
    expect(JSON.parse(saved[saved.length - 1]!).keys).toEqual({ session: { "b.0": "SESSION-B" } });
    expect(sock().ended).toBe(1);

    // Opened again from the text: the same credentials and keys.
    await createBaileysTransport().open({ auth: saved[saved.length - 1]!, persist: async () => {}, handlers: handlers() });
    const restored = h.config!.auth as { creds: unknown; keys: { get: (type: string, ids: string[]) => Promise<unknown> } };
    expect(restored.creds).toMatchObject({ registrationId: 7, me: { id: "5215512345678:3@s.whatsapp.net" } });
    expect(await restored.keys.get("session", ["b.0", "zz"])).toEqual({ "b.0": "SESSION-B", zz: null });
  });

  it("reads the groups as an id, a name and a count, never the people", async () => {
    const socket = await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: handlers() });
    expect(await socket.fetchGroups()).toEqual([{ jid: "1@g.us", subject: "Acme", participantCount: 4 }]);
  });

  it("learns that the number was removed from a group, and refreshes the others a moment later", async () => {
    vi.useFakeTimers();
    const seen = handlers();
    await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: seen });
    sock().ev.emit("group-participants.update", { id: "1@g.us", action: "remove", participants: [{ id: "99887766:3@lid" }] });
    expect(seen.onGroupRemoved).toHaveBeenCalledWith("1@g.us");
    sock().ev.emit("group-participants.update", { id: "2@g.us", action: "remove", participants: [{ id: "somebody-else@lid" }] });
    expect(seen.onGroupRemoved).toHaveBeenCalledTimes(1);
    expect(seen.onGroups).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(seen.onGroups).toHaveBeenCalledWith([{ jid: "1@g.us", subject: "Acme", participantCount: 4 }]);
  });

  it("logs the device out at WhatsApp on request, and says nothing more after it", async () => {
    const seen = handlers();
    const socket = await createBaileysTransport().open({ auth: null, persist: async () => {}, handlers: seen });
    await socket.logout();
    expect(sock().loggedOut).toBe(1);
    sock().ev.emit("connection.update", { connection: "close" });
    sock().ev.emit("messages.upsert", { type: "notify", messages: [{ key: { remoteJid: "1@g.us" } }] });
    expect(seen.onConnection).not.toHaveBeenCalled();
    expect(seen.onMessage).not.toHaveBeenCalled();
  });
});
