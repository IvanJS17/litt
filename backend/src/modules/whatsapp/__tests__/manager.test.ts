import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[] }));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));

import { open } from "../whatsapp.secrets";
import { createIngest } from "../whatsapp.ingest";
import { WhatsappManager, accountTail } from "../whatsapp.manager";
import { RECONNECT_BASE_MS } from "../whatsapp.shared";
import { LAWYER, PROJECT, ORG, OTHER_ORG, OWNER, clock, fakeTransport, id, world } from "./world";

const QR = "2@fake-pairing-code-not-a-real-one";
const SESSION = "SECRET-SESSION-TEXT-with-keys";
let db: ReturnType<typeof world>;
let transport: ReturnType<typeof fakeTransport>;
const session = (org = ORG) => db.tables.whatsapp_sessions!.find((row) => row.org_id === org)!;
const manager = (holder: string, t = transport) =>
  new WhatsappManager({ db: db.db, transport: t, ingest: createIngest({ db: db.db, now: () => clock.now }), holder, now: () => clock.now, random: () => 1 });
const request = (extra: Record<string, unknown> = {}) =>
  db.tables.whatsapp_sessions!.push({
    org_id: ORG, status: "starting", wanted: true, closed_reason: null, last_error: null, creds_encrypted: null, creds_iv: null, creds_tag: null,
    qr_encrypted: null, account_tail: null, linked_by: OWNER, linked_at: null, lease_holder: null, lease_expires_at: null, ...extra,
  });

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-whatsapp-suite";
  clock.now = 1_800_000_000_000;
  h.audits = [];
  db = world({ whatsapp_sessions: [], whatsapp_groups: [] });
  transport = fakeTransport();
});
afterEach(() => vi.restoreAllMocks());

describe("linking a number", () => {
  it("shows a code, then connects: the code is stored encrypted and cleared, the first link is audited, and the groups are read", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    expect(transport.sockets).toHaveLength(1);
    expect(transport.sockets[0]!.auth).toBeNull();
    transport.sockets[0]!.handlers.onConnection({ kind: "qr", qr: QR });
    await vi.waitFor(() => expect(session().status).toBe("waiting_qr"));
    expect(JSON.stringify(db.tables)).not.toContain(QR);
    expect(open({ encrypted: session().qr_encrypted as string, iv: session().qr_iv as string, tag: session().qr_tag as string })).toBe(QR);
    expect(Date.parse(session().qr_expires_at as string)).toBe(clock.now + 60_000);

    transport.sockets[0]!.groups = [{ jid: "120363@g.us", subject: "Acme - asuntos", participantCount: 4 }];
    transport.sockets[0]!.handlers.onConnection({ kind: "open", accountJid: "5215512345678:12@s.whatsapp.net" });
    await vi.waitFor(() => expect(session().status).toBe("connected"));
    await vi.waitFor(() => expect(db.tables.whatsapp_groups).toHaveLength(1));
    expect(session()).toMatchObject({ account_tail: "5678", qr_encrypted: null, qr_expires_at: null, closed_reason: null });
    expect(session().linked_at).toEqual(expect.any(String));
    expect(db.tables.whatsapp_groups![0]).toMatchObject({ org_id: ORG, group_jid: "120363@g.us", subject: "Acme - asuntos", participant_count: 4 });
    expect(db.tables.whatsapp_groups![0]!.project_id ?? null).toBeNull();
    expect(h.audits.map((event) => event.action)).toEqual(["whatsapp.linked"]);
    expect(h.audits[0]).toMatchObject({ userId: OWNER, orgId: ORG });
  });

  it("handles what the socket reports in the order it came: a code followed at once by the connection ends connected", async () => {
    request();
    await manager("w1").tick();
    const { handlers } = transport.sockets[0]!;
    handlers.onConnection({ kind: "qr", qr: QR });
    handlers.onConnection({ kind: "open", accountJid: "5215512345678@s.whatsapp.net" });
    await vi.waitFor(() => expect(session().status).toBe("connected"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(session()).toMatchObject({ status: "connected", qr_encrypted: null });
  });

  it("keeps the number's last four digits only", () => {
    expect(accountTail("5215512345678:12@s.whatsapp.net")).toBe("5678");
    expect(accountTail("123@s.whatsapp.net")).toBeNull();
    expect(accountTail(null)).toBeNull();
  });

  it("never writes the code or the session to the log", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    const writes = vi.spyOn(process.stdout, "write");
    request();
    await manager("w1").tick();
    transport.sockets[0]!.handlers.onConnection({ kind: "qr", qr: QR });
    await transport.sockets[0]!.persist(SESSION);
    await vi.waitFor(() => expect(session().qr_encrypted).toBeTruthy());
    const seen = JSON.stringify([...logs.map((spy) => spy.mock.calls), writes.mock.calls.map((call) => String(call[0]))]);
    expect(seen).not.toContain(QR);
    expect(seen).not.toContain(SESSION);
  });

  it("saves the session encrypted, and opens it again from what was saved", async () => {
    request();
    await manager("w1").tick();
    await transport.sockets[0]!.persist(SESSION);
    expect(JSON.stringify(db.tables)).not.toContain(SESSION);
    expect(session().creds_encrypted).toEqual(expect.any(String));
    expect(session().creds_iv).toEqual(expect.any(String));
    expect(session().creds_tag).toEqual(expect.any(String));

    // A new process (the old one is gone and its lease lapsed) restores the same session.
    clock.now += 31_000;
    const second = fakeTransport();
    await manager("w2", second).tick();
    expect(second.sockets[0]!.auth).toBe(SESSION);
  });

  it("does not save the session in clear when the encryption key is missing", async () => {
    request();
    await manager("w1").tick();
    delete process.env.MCP_CONNECTORS_ENCRYPTION_SECRET;
    delete process.env.USER_API_KEYS_ENCRYPTION_SECRET;
    await expect(transport.sockets[0]!.persist(SESSION)).rejects.toThrow();
    expect(session().creds_encrypted).toBeNull();
    expect(JSON.stringify(db.tables)).not.toContain(SESSION);
  });

  it("after pairing, WhatsApp asks for a new connection: it is reopened at once with the saved session, not counted as a failure", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    await transport.sockets[0]!.persist(SESSION);
    transport.sockets[0]!.handlers.onConnection({ kind: "close", statusCode: 515 });
    await vi.waitFor(() => expect(transport.sockets).toHaveLength(2));
    expect(transport.sockets[1]!.auth).toBe(SESSION);
    expect(session().status).not.toBe("disconnected");
  });

  it("gives up on a code nobody scanned after three rounds and waits for a new request", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    for (let round = 1; round <= 3; round++) {
      await vi.waitFor(() => expect(transport.sockets).toHaveLength(round));
      transport.sockets[round - 1]!.handlers.onConnection({ kind: "close", statusCode: 408 });
      if (round < 3) await vi.waitFor(() => expect(transport.sockets).toHaveLength(round + 1));
    }
    await vi.waitFor(() => expect(session()).toMatchObject({ status: "disconnected", last_error: "qr_expired", qr_encrypted: null }));
    expect(worker.liveOrgs()).toEqual([]);
    await worker.tick();
    await worker.tick();
    expect(transport.opened).toBe(3);
  });
});

describe("one live socket per firm", () => {
  it("a second process does not open the firm while the first holds it, and takes over only after the lease lapses", async () => {
    request();
    const first = manager("w1");
    const secondTransport = fakeTransport();
    const second = manager("w2", secondTransport);
    await first.tick();
    await second.tick();
    expect(transport.opened).toBe(1);
    expect(secondTransport.opened).toBe(0);
    expect(session().lease_holder).toBe("w1");

    // The first keeps renewing: the second still waits.
    clock.now += 20_000;
    await first.tick();
    clock.now += 20_000;
    await second.tick();
    expect(secondTransport.opened).toBe(0);

    // The first stops (a crash): nothing renews, and the lease lapses.
    clock.now += 31_000;
    await second.tick();
    expect(secondTransport.opened).toBe(1);
    expect(session().lease_holder).toBe("w2");

    // The first wakes up: it has lost the firm, ends its socket and never logs the device out.
    await first.tick();
    expect(transport.sockets[0]!.closeCalls).toBe(1);
    expect(transport.sockets[0]!.logoutCalls).toBe(0);
    expect(first.liveOrgs()).toEqual([]);
  });

  it("a worker keeps no more firms than its limit", async () => {
    request();
    db.tables.whatsapp_sessions!.push({ ...session(), org_id: OTHER_ORG, lease_holder: null });
    const limited = new WhatsappManager({ db: db.db, transport, ingest: createIngest({ db: db.db }), holder: "w1", now: () => clock.now, maxSessions: 1 });
    await limited.tick();
    expect(transport.opened).toBe(1);
  });

  it("never opens a session whose row says it is closed", async () => {
    request({ status: "closed", closed_reason: "banned" });
    await manager("w1").tick();
    expect(transport.opened).toBe(0);
  });
});

describe("unlinking", () => {
  it("the worker that holds the socket logs the device out and deletes the row", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    session().wanted = false;
    await worker.tick();
    expect(transport.sockets[0]!.logoutCalls).toBe(1);
    expect(db.tables.whatsapp_sessions).toEqual([]);
    expect(worker.liveOrgs()).toEqual([]);
  });

  it("a row nobody holds is deleted by a worker that claims it", async () => {
    request({ wanted: false });
    await manager("w1").tick();
    expect(db.tables.whatsapp_sessions).toEqual([]);
    expect(transport.opened).toBe(0);
  });

  it("a save that arrives after the unlink does not bring the credentials back", async () => {
    request();
    await manager("w1").tick();
    session().wanted = false;
    await transport.sockets[0]!.persist(SESSION);
    expect(session().creds_encrypted).toBeNull();
  });
});

describe("when WhatsApp ends the session", () => {
  it.each([
    [401, "logged_out"],
    [403, "banned"],
    [500, "other"],
  ])("code %i closes it as %s: credentials wiped, audited, never reconnected", async (code, reason) => {
    request();
    const worker = manager("w1");
    await worker.tick();
    await transport.sockets[0]!.persist(SESSION);
    transport.sockets[0]!.handlers.onConnection({ kind: "close", statusCode: code });
    await vi.waitFor(() => expect(session().status).toBe("closed"));
    expect(session()).toMatchObject({ closed_reason: reason, creds_encrypted: null, qr_encrypted: null, lease_holder: null });
    expect(session().closed_at).toEqual(expect.any(String));
    expect(h.audits).toEqual([expect.objectContaining({ action: "whatsapp.session_closed", userId: OWNER, orgId: ORG, detail: { org_id: ORG, reason } })]);
    await worker.tick();
    expect(transport.opened).toBe(1);
  });

  it("reconnects a dropped connection with a longer wait each time, and says so", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    transport.sockets[0]!.handlers.onConnection({ kind: "open", accountJid: "5215512345678@s.whatsapp.net" });
    await vi.waitFor(() => expect(session().status).toBe("connected"));
    transport.sockets[0]!.handlers.onConnection({ kind: "close", statusCode: 428 });
    await vi.waitFor(() => expect(session()).toMatchObject({ status: "disconnected", last_error: "connection" }));
    // Too soon: not yet.
    await worker.tick();
    expect(transport.opened).toBe(1);
    clock.now += RECONNECT_BASE_MS;
    await worker.tick();
    expect(transport.opened).toBe(2);
    // It fails again: the wait doubles.
    transport.sockets[1]!.handlers.onConnection({ kind: "close", statusCode: 428 });
    await vi.waitFor(() => expect(session().status).toBe("disconnected"));
    clock.now += RECONNECT_BASE_MS;
    await worker.tick();
    expect(transport.opened).toBe(2);
    clock.now += RECONNECT_BASE_MS;
    await worker.tick();
    expect(transport.opened).toBe(3);
    // It works: the count starts again and the status is connected.
    transport.sockets[2]!.handlers.onConnection({ kind: "open", accountJid: "5215512345678@s.whatsapp.net" });
    await vi.waitFor(() => expect(session()).toMatchObject({ status: "connected", last_error: null }));
    expect(h.audits.map((event) => event.action)).toEqual(["whatsapp.linked"]);
  });

  it("a socket that cannot even be opened is retried later, not lost", async () => {
    request();
    transport.failNext = new Error("offline");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const worker = manager("w1");
    await worker.tick();
    expect(session()).toMatchObject({ status: "disconnected", last_error: "connection" });
    clock.now += RECONNECT_BASE_MS;
    await worker.tick();
    expect(transport.sockets).toHaveLength(1);
  });

  it("events of a socket that was replaced are ignored", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    const old = transport.sockets[0]!;
    old.handlers.onConnection({ kind: "close", statusCode: 515 });
    await vi.waitFor(() => expect(transport.sockets).toHaveLength(2));
    old.handlers.onConnection({ kind: "close", statusCode: 401 });
    await worker.tick();
    expect(session().status).not.toBe("closed");
  });
});

describe("groups", () => {
  async function connected() {
    request();
    const worker = manager("w1");
    await worker.tick();
    transport.sockets[0]!.groups = [
      { jid: "1@g.us", subject: "Acme", participantCount: 3 },
      { jid: "2@g.us", subject: "Beta", participantCount: 8 },
    ];
    transport.sockets[0]!.handlers.onConnection({ kind: "open", accountJid: "5215512345678@s.whatsapp.net" });
    await vi.waitFor(() => expect(db.tables.whatsapp_groups).toHaveLength(2));
    return worker;
  }

  it("keeps only the id, the name and the size of each group", async () => {
    await connected();
    expect(Object.keys(db.tables.whatsapp_groups![0]!).sort()).toEqual(["group_jid", "id", "last_seen_at", "org_id", "participant_count", "subject"]);
  });

  it("refreshing a group keeps its assignment; a group the number is no longer in goes away, and an assigned one is audited", async () => {
    const worker = await connected();
    db.tables.whatsapp_groups![0]!.project_id = PROJECT;
    db.tables.whatsapp_groups![0]!.assigned_at = "2026-12-08T00:00:00Z";
    transport.sockets[0]!.handlers.onGroups([{ jid: "1@g.us", subject: "Acme (renombrado)", participantCount: 5 }]);
    await vi.waitFor(() => expect(db.tables.whatsapp_groups![0]).toMatchObject({ subject: "Acme (renombrado)", participant_count: 5, project_id: PROJECT }));
    transport.sockets[0]!.handlers.onGroupRemoved("1@g.us");
    await vi.waitFor(() => expect(db.tables.whatsapp_groups).toHaveLength(1));
    expect(h.audits.map((event) => event.action)).toEqual(["whatsapp.linked", "whatsapp.group_unassigned"]);
    expect(h.audits[1]!.detail).toMatchObject({ by: "number_left_group" });

    // The hourly read: the second group is gone too.
    transport.sockets[0]!.groups = [];
    clock.now += 31 * 60_000;
    await worker.tick();
    expect(db.tables.whatsapp_groups).toEqual([]);
  });

  it("a failed read of the groups deletes nothing", async () => {
    const worker = await connected();
    vi.spyOn(console, "error").mockImplementation(() => {});
    transport.sockets[0]!.groupsError = new Error("rate limited");
    clock.now += 31 * 60_000;
    await worker.tick();
    expect(db.tables.whatsapp_groups).toHaveLength(2);
  });

  it("a read of the groups that fails is tried again in minutes, not half an hour, and never faster than that", async () => {
    const worker = await connected();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const socket = transport.sockets[0]!;
    let reads = 0;
    const fetchGroups = socket.fetchGroups.bind(socket);
    socket.fetchGroups = async () => (reads++, fetchGroups());
    socket.groupsError = new Error("rate limited");
    clock.now += 31 * 60_000;
    await worker.tick();
    expect(reads).toBe(1);
    // Ticks every few seconds do not hammer WhatsApp.
    for (let i = 0; i < 20; i++) {
      clock.now += 3_000;
      await worker.tick();
    }
    expect(reads).toBe(1);
    // After the first wait (two minutes) it reads again; still failing, the wait doubles.
    clock.now += 2 * 60_000;
    await worker.tick();
    expect(reads).toBe(2);
    clock.now += 3 * 60_000;
    await worker.tick();
    expect(reads).toBe(2);
    // Once it works the list is back, and the next read is the ordinary one.
    socket.groupsError = null;
    socket.groups = [{ jid: "3@g.us", subject: "Gamma", participantCount: 2 }];
    clock.now += 2 * 60_000;
    await worker.tick();
    expect(db.tables.whatsapp_groups!.map((group) => group.subject)).toEqual(["Gamma"]);
    expect(reads).toBe(3);
    clock.now += 20 * 60_000;
    await worker.tick();
    expect(reads).toBe(3);
  });

  it("the first read failing right after linking is also retried in minutes", async () => {
    request();
    const worker = manager("w1");
    await worker.tick();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const socket = transport.sockets[0]!;
    socket.groupsError = new Error("rate limited");
    socket.handlers.onConnection({ kind: "open", accountJid: "5215512345678@s.whatsapp.net" });
    await vi.waitFor(() => expect(session().status).toBe("connected"));
    socket.groupsError = null;
    socket.groups = [{ jid: "1@g.us", subject: "Acme", participantCount: 3 }];
    clock.now += 2 * 60_000 + 1_000;
    await worker.tick();
    expect(db.tables.whatsapp_groups).toHaveLength(1);
  });

  it("a person asking for the list (the page opened, or the button) reads it at once, and asking again within half a minute does not read again", async () => {
    const worker = await connected();
    const socket = transport.sockets[0]!;
    let reads = 0;
    const fetchGroups = socket.fetchGroups.bind(socket);
    socket.fetchGroups = async () => (reads++, fetchGroups());
    socket.groups = [{ jid: "1@g.us", subject: "Acme", participantCount: 3 }, { jid: "2@g.us", subject: "Beta", participantCount: 8 }, { jid: "4@g.us", subject: "Delta", participantCount: 5 }];
    clock.now += 60_000;
    session().groups_requested_at = new Date(clock.now).toISOString();
    await worker.tick();
    expect(reads).toBe(1);
    expect(db.tables.whatsapp_groups).toHaveLength(3);
    // The same request is not served twice; a new one inside the throttle waits for it to pass.
    await worker.tick();
    expect(reads).toBe(1);
    clock.now += 5_000;
    session().groups_requested_at = new Date(clock.now).toISOString();
    await worker.tick();
    expect(reads).toBe(1);
    clock.now += 30_000;
    await worker.tick();
    expect(reads).toBe(2);
  });

  it("the people of a group are never kept: only a count", async () => {
    await connected();
    expect(JSON.stringify(db.tables.whatsapp_groups)).not.toMatch(/participants|@s\.whatsapp\.net/);
  });
});

void LAWYER;
void id;
