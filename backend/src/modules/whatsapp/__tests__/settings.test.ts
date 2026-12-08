import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[] }));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));
import { assignGroup, getQr, getWhatsappStatus, requestGroupRefresh, startLink, unassignGroup, unlink } from "../whatsapp.settings";
import { seal } from "../whatsapp.secrets";
import { ADMIN, CLOSED_MATTER, CLOSED_PROJECT, HIDDEN_MATTER, HIDDEN_PROJECT, LAWYER, LITIGATION, LITIGATION_PROJECT, MATTER, PUBLIC_MATTER, PUBLIC_PROJECT, NOT_MINE_MATTER, NOT_MINE_PROJECT, ORG, OTHER_FIRM_MATTER, OTHER_FIRM_PROJECT, OTHER_ORG, OWNER, PERSONAL_ORG, PROJECT, PUPIL, STRANGER, clock, id, world } from "./world";

const GROUP = id(500);
const OTHER_GROUP = id(501);
let db: ReturnType<typeof world>;
const as = (userId: string, orgId: unknown = ORG) => ({ userId, userEmail: `${userId}@test.local`, orgId });
const session = () => db.tables.whatsapp_sessions![0]!;

beforeEach(() => {
  process.env.MCP_CONNECTORS_ENCRYPTION_SECRET = "test-secret-for-the-whatsapp-suite";
  process.env.WHATSAPP_ENABLED = "true";
  clock.now = Date.now();
  h.audits = [];
  db = world({
    whatsapp_sessions: [],
    whatsapp_groups: [
      { id: GROUP, org_id: ORG, group_jid: "1@g.us", subject: "Acme", participant_count: 3, matter_id: null },
      { id: OTHER_GROUP, org_id: OTHER_ORG, group_jid: "9@g.us", subject: "Ajeno", participant_count: 2, matter_id: null },
    ],
  });
});
afterEach(() => {
  delete process.env.WHATSAPP_ENABLED;
});

const link = (extra: Record<string, unknown> = {}) =>
  db.tables.whatsapp_sessions!.push({ org_id: ORG, status: "connected", wanted: true, linked_by: OWNER, account_tail: "5678", linked_at: "2026-12-08T00:00:00Z", last_seen_at: "2026-12-08T00:00:00Z", lease_holder: "w1", lease_expires_at: new Date(Date.now() + 20_000).toISOString(), ...extra });

describe("who may use the link", () => {
  it("an owner and an admin do; a lawyer and a pupil are refused with 403; a stranger and a personal space see nothing", async () => {
    expect((await getWhatsappStatus(db.db, as(OWNER))).ok).toBe(true);
    expect((await getWhatsappStatus(db.db, as(ADMIN))).ok).toBe(true);
    for (const member of [LAWYER, PUPIL]) {
      expect(await getWhatsappStatus(db.db, as(member))).toMatchObject({ ok: false, kind: "forbidden", code: "org_admin_required" });
      expect(await startLink(db.db, as(member))).toMatchObject({ ok: false, kind: "forbidden" });
      expect(await unlink(db.db, as(member))).toMatchObject({ ok: false, kind: "forbidden" });
      expect(await getQr(db.db, as(member))).toMatchObject({ ok: false, kind: "forbidden" });
      expect(await assignGroup(db.db, { ...as(member), groupId: GROUP, body: { matter_id: MATTER, project_id: PROJECT } })).toMatchObject({ ok: false, kind: "forbidden" });
      expect(await unassignGroup(db.db, { ...as(member), groupId: GROUP })).toMatchObject({ ok: false, kind: "forbidden" });
    }
    expect(await getWhatsappStatus(db.db, as(STRANGER))).toMatchObject({ ok: false, kind: "not_found" });
    expect(await getWhatsappStatus(db.db, as(STRANGER, PERSONAL_ORG))).toMatchObject({ ok: false, kind: "not_found" });
    expect(await getWhatsappStatus(db.db, as(OWNER, "not-a-uuid"))).toMatchObject({ ok: false, kind: "not_found" });
    expect(db.tables.whatsapp_sessions).toEqual([]);
    expect(h.audits).toEqual([]);
  });
});

describe("the flag", () => {
  it("off: the status says the server does not offer it, and linking is refused", async () => {
    delete process.env.WHATSAPP_ENABLED;
    expect(await getWhatsappStatus(db.db, as(OWNER))).toEqual({ ok: true, data: { available: false, session: null, groups: [], matters: [] } });
    expect(await startLink(db.db, as(OWNER))).toMatchObject({ ok: false, kind: "unavailable", code: "whatsapp_unavailable" });
    expect(await getQr(db.db, as(OWNER))).toMatchObject({ ok: false, kind: "unavailable", code: "whatsapp_unavailable" });
    expect(db.tables.whatsapp_sessions).toEqual([]);
  });

  it("only the exact word «true» turns it on", async () => {
    for (const value of ["1", "TRUE", "yes", ""]) {
      process.env.WHATSAPP_ENABLED = value;
      expect((await getWhatsappStatus(db.db, as(OWNER))).ok && (await getWhatsappStatus(db.db, as(OWNER)))).toMatchObject({ data: { available: false } });
    }
  });
});

describe("asking to link", () => {
  it("creates the request for the worker, attributed to who asked, with no session yet", async () => {
    const result = await startLink(db.db, as(ADMIN));
    expect(result).toEqual({ ok: true, data: { status: "starting" } });
    expect(session()).toMatchObject({ org_id: ORG, status: "starting", wanted: true, linked_by: ADMIN, creds_encrypted: null, qr_encrypted: null });
  });

  it("asking again while a code is shown changes nothing; a number that works cannot be replaced from here", async () => {
    await startLink(db.db, as(OWNER));
    session().status = "waiting_qr";
    expect(await startLink(db.db, as(ADMIN))).toEqual({ ok: true, data: { status: "waiting_qr" } });
    expect(session().linked_by).toBe(OWNER);
    session().status = "connected";
    expect(await startLink(db.db, as(OWNER))).toMatchObject({ ok: false, kind: "conflict", code: "whatsapp_already_linked" });
    Object.assign(session(), { status: "disconnected", last_error: "connection" });
    expect(await startLink(db.db, as(OWNER))).toMatchObject({ ok: false, kind: "conflict", code: "whatsapp_already_linked" });
  });

  it("a closed session, or a code that expired, can be linked again from the start", async () => {
    link({ status: "closed", closed_reason: "banned", closed_at: "2026-12-08T00:00:00Z" });
    expect((await startLink(db.db, as(OWNER))).ok).toBe(true);
    expect(session()).toMatchObject({ status: "starting", closed_reason: null, closed_at: null, account_tail: null, linked_at: null, linked_by: OWNER });
    Object.assign(session(), { status: "disconnected", last_error: "qr_expired" });
    expect((await startLink(db.db, as(OWNER))).ok).toBe(true);
    expect(session()).toMatchObject({ status: "starting", last_error: null });
  });

  it("while an unlink is being finished, a new link waits", async () => {
    link({ wanted: false });
    expect(await startLink(db.db, as(OWNER))).toMatchObject({ ok: false, kind: "conflict", code: "whatsapp_unlinking" });
  });
});

describe("the code", () => {
  it("is shown as an image to the owner while it is valid, never as text, and never after it expires", async () => {
    const sealed = seal("2@the-pairing-text")!;
    link({ status: "waiting_qr", qr_encrypted: sealed.encrypted, qr_iv: sealed.iv, qr_tag: sealed.tag, qr_expires_at: new Date(clock.now + 30_000).toISOString() });
    const shown = await getQr(db.db, as(OWNER), { now: () => clock.now });
    expect(shown).toMatchObject({ ok: true, data: { status: "waiting_qr", qr_svg: expect.stringContaining("<svg") } });
    expect(JSON.stringify(shown)).not.toContain("the-pairing-text");
    const lapsed = await getQr(db.db, as(OWNER), { now: () => clock.now + 31_000 });
    expect(lapsed).toMatchObject({ ok: true, data: { qr_svg: null, expires_at: null } });
  });

  it("is never part of the status", async () => {
    const sealed = seal("2@the-pairing-text")!;
    link({ status: "waiting_qr", qr_encrypted: sealed.encrypted, qr_iv: sealed.iv, qr_tag: sealed.tag, qr_expires_at: new Date(clock.now + 30_000).toISOString() });
    const status = await getWhatsappStatus(db.db, as(OWNER));
    expect(JSON.stringify(status)).not.toMatch(/qr_|pairing|<svg/);
  });

  it("nothing is shown with no link, or when the connection is open", async () => {
    expect(await getQr(db.db, as(OWNER))).toMatchObject({ ok: true, data: { qr_svg: null } });
    link();
    expect(await getQr(db.db, as(OWNER))).toMatchObject({ ok: true, data: { status: "connected", qr_svg: null } });
  });
});

describe("the status", () => {
  it("reports what a person can act on, never the credentials, the whole number or a group's id at WhatsApp", async () => {
    link({ creds_encrypted: "AAAA", creds_iv: "BBBB", creds_tag: "CCCC" });
    const result = await getWhatsappStatus(db.db, as(OWNER));
    expect(result).toMatchObject({ ok: true, data: { available: true, session: { status: "connected", account_tail: "5678", worker_stale: false } } });
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/creds|AAAA|BBBB|CCCC|1@g\.us|lease/);
    // Only this firm's groups.
    expect((result as { data: { groups: { id: string }[] } }).data.groups.map((group) => group.id)).toEqual([GROUP]);
  });

  it("says the service is not responding when no process has held the connection for a while", async () => {
    link({ lease_holder: "w1", lease_expires_at: new Date(Date.now() - 10 * 60_000).toISOString() });
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { session: { worker_stale: true } } });
    session().status = "closed";
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { session: { worker_stale: false } } });
  });

  it("a request the service has not picked up yet is not called silent at once, only after a couple of minutes", async () => {
    link({ status: "starting", linked_at: null, lease_holder: null, lease_expires_at: null, updated_at: new Date(Date.now() - 5_000).toISOString() });
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { session: { status: "starting", worker_stale: false } } });
    session().updated_at = new Date(Date.now() - 5 * 60_000).toISOString();
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { session: { worker_stale: true } } });
  });

  it("shows the name of an assigned matter only to a reader who can open it", async () => {
    link();
    db.tables.whatsapp_groups![0]!.matter_id = MATTER;
    db.tables.whatsapp_groups![0]!.assigned_at = "2026-12-08T00:00:00Z";
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { groups: [{ matter_id: MATTER, matter_name: "Iguala Acme", project_id: PROJECT }] } });
    // The admin can write in it too; a third reader who cannot sees the assignment but not its name.
    db.tables.matter_memberships!.length = 0;
    expect(await getWhatsappStatus(db.db, as(ADMIN))).toMatchObject({ data: { groups: [{ matter_id: MATTER, matter_name: null, project_id: null }] } });
  });

  it("a row whose owner unlinked it is not a link", async () => {
    link({ wanted: false });
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { available: true, session: null, groups: [] } });
  });
});

describe("unlinking", () => {
  it("deletes the saved session, the code and the groups at once, and records it", async () => {
    link({ creds_encrypted: "AAAA", creds_iv: "BBBB", creds_tag: "CCCC", qr_encrypted: "QQ" });
    expect(await unlink(db.db, as(ADMIN))).toEqual({ ok: true, data: { unlinked: true } });
    expect(session()).toMatchObject({ wanted: false, creds_encrypted: null, creds_iv: null, creds_tag: null, qr_encrypted: null });
    expect(db.tables.whatsapp_groups!.map((group) => group.id)).toEqual([OTHER_GROUP]);
    expect(h.audits).toEqual([expect.objectContaining({ action: "whatsapp.unlinked", userId: ADMIN, orgId: ORG, detail: { org_id: ORG } })]);
  });

  it("with no process holding the connection, the row goes at once", async () => {
    link({ lease_holder: null, lease_expires_at: null });
    await unlink(db.db, as(OWNER));
    expect(db.tables.whatsapp_sessions).toEqual([]);
  });

  it("unlinking what is not linked is not an error", async () => {
    expect(await unlink(db.db, as(OWNER))).toEqual({ ok: true, data: { unlinked: true } });
    expect(h.audits).toEqual([]);
  });
});

describe("asking for the list of groups again", () => {
  it("an owner or admin asks while connected: the worker is told once, and a second ask inside the throttle changes nothing", async () => {
    link();
    expect(await requestGroupRefresh(db.db, as(ADMIN))).toEqual({ ok: true, data: { requested: true } });
    const first = session().groups_requested_at;
    expect(typeof first).toBe("string");
    expect(await requestGroupRefresh(db.db, as(OWNER))).toEqual({ ok: true, data: { requested: true } });
    expect(session().groups_requested_at).toBe(first);
    expect(h.audits).toEqual([]);
  });

  it("is refused to a lawyer and a pupil, and does nothing when no number is connected or the flag is off", async () => {
    link();
    for (const member of [LAWYER, PUPIL]) expect(await requestGroupRefresh(db.db, as(member))).toMatchObject({ ok: false, kind: "forbidden" });
    expect(session().groups_requested_at ?? null).toBeNull();
    session().status = "waiting_qr";
    expect(await requestGroupRefresh(db.db, as(OWNER))).toEqual({ ok: true, data: { requested: false } });
    expect(session().groups_requested_at ?? null).toBeNull();
    session().status = "connected";
    delete process.env.WHATSAPP_ENABLED;
    expect(await requestGroupRefresh(db.db, as(OWNER))).toEqual({ ok: true, data: { requested: false } });
  });
});

describe("assigning a group to a matter", () => {
  const body = { matter_id: MATTER, project_id: PROJECT };

  it("an owner or an admin who writes in the matter assigns the group; it is recorded with ids only", async () => {
    link();
    expect(await assignGroup(db.db, { ...as(ADMIN), groupId: GROUP, body })).toEqual({ ok: true, data: { assigned: true } });
    expect(db.tables.whatsapp_groups![0]).toMatchObject({ matter_id: MATTER, assigned_by: ADMIN });
    expect(h.audits).toEqual([
      expect.objectContaining({ action: "whatsapp.group_assigned", userId: ADMIN, orgId: ORG, projectId: PROJECT, detail: { org_id: ORG, group_id: GROUP, matter_id: MATTER, previous_matter_id: null } }),
    ]);
    expect(JSON.stringify(h.audits)).not.toMatch(/Acme|1@g\.us/);
  });

  it("a matter that is not a retainer takes a group too: private with a seat, or public with a seat", async () => {
    link();
    expect(await assignGroup(db.db, { ...as(ADMIN), groupId: GROUP, body: { matter_id: LITIGATION, project_id: LITIGATION_PROJECT } })).toEqual({ ok: true, data: { assigned: true } });
    expect(db.tables.whatsapp_groups![0]).toMatchObject({ matter_id: LITIGATION, assigned_by: ADMIN });
    expect(await assignGroup(db.db, { ...as(ADMIN), groupId: GROUP, body: { matter_id: PUBLIC_MATTER, project_id: PUBLIC_PROJECT } })).toEqual({ ok: true, data: { assigned: true } });
    expect(db.tables.whatsapp_groups![0]!.matter_id).toBe(PUBLIC_MATTER);
  });

  it("refuses a private matter the person has no seat in, a closed one, and a project that does not belong to the matter", async () => {
    link();
    for (const [matter_id, project_id] of [[HIDDEN_MATTER, HIDDEN_PROJECT], [CLOSED_MATTER, CLOSED_PROJECT], [LITIGATION, PROJECT]]) {
      expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: { matter_id, project_id } })).toMatchObject({ ok: false, kind: "unprocessable", code: "whatsapp_matter_not_eligible" });
    }
    // An archived project is gone for everyone.
    db.tables.projects!.find((row) => row.id === LITIGATION_PROJECT)!.archived_at = "2026-12-01T00:00:00Z";
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: { matter_id: LITIGATION, project_id: LITIGATION_PROJECT } })).toMatchObject({ ok: false, kind: "unprocessable" });
    expect(db.tables.whatsapp_groups![0]!.matter_id ?? null).toBeNull();
    expect(h.audits).toEqual([]);
  });

  it("the page lists exactly the matters the backend accepts, for every person and every matter of the world", async () => {
    link();
    const all = db.tables.matters!.map((row) => ({ matter_id: row.id as string, project_id: row.project_id as string }));
    for (const who of [OWNER, ADMIN]) {
      const status = await getWhatsappStatus(db.db, as(who));
      const listed = new Set(status.ok ? status.data.matters.map((matter) => matter.matter_id) : []);
      expect(listed.size).toBeGreaterThan(1);
      for (const target of all) {
        db.tables.whatsapp_groups![0]!.matter_id = null;
        const answer = await assignGroup(db.db, { ...as(who), groupId: GROUP, body: { matter_id: target.matter_id, project_id: target.project_id } });
        expect(answer.ok, `${who} -> ${target.matter_id}`).toBe(listed.has(target.matter_id));
      }
    }
    const ids = ((await getWhatsappStatus(db.db, as(OWNER))) as { data: { matters: { matter_id: string }[] } }).data.matters.map((matter) => matter.matter_id);
    expect(ids.sort()).toEqual([LITIGATION, MATTER].sort());
  });

  it("a group has one matter: assigning again replaces it, and the audit shows the earlier one", async () => {
    link();
    // The owner is a member of the second matter as well.
    db.tables.matter_memberships!.push({ matter_id: NOT_MINE_MATTER, user_id: OWNER, role: "matter_owner", status: "active" });
    await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body });
    await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: { matter_id: NOT_MINE_MATTER, project_id: NOT_MINE_PROJECT } });
    expect(db.tables.whatsapp_groups![0]!.matter_id).toBe(NOT_MINE_MATTER);
    expect(h.audits[1]!.detail).toMatchObject({ previous_matter_id: MATTER });
  });

  it("refuses a matter the person cannot write in, and another firm's matter, and changes nothing", async () => {
    link();
    // The admin only views the second matter.
    expect(await assignGroup(db.db, { ...as(ADMIN), groupId: GROUP, body: { matter_id: NOT_MINE_MATTER, project_id: NOT_MINE_PROJECT } })).toMatchObject({ ok: false, kind: "unprocessable", code: "whatsapp_matter_not_eligible" });
    // The owner writes in a matter of another firm: still not this firm's.
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: { matter_id: OTHER_FIRM_MATTER, project_id: OTHER_FIRM_PROJECT } })).toMatchObject({ ok: false, kind: "unprocessable", code: "whatsapp_matter_not_eligible" });
    expect(db.tables.whatsapp_groups![0]!.matter_id ?? null).toBeNull();
    expect(h.audits).toEqual([]);
  });

  it("refuses a group of another firm, a made-up id and a body with no matter", async () => {
    link();
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: OTHER_GROUP, body })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: "nope", body })).toMatchObject({ ok: false, kind: "not_found" });
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: {} })).toMatchObject({ ok: false, kind: "validation" });
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: null })).toMatchObject({ ok: false, kind: "validation" });
    expect(db.tables.whatsapp_groups!.every((group) => (group.matter_id ?? null) === null)).toBe(true);
  });

  it("unassigning makes the group ignored again, and is recorded once", async () => {
    link();
    await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body });
    expect(await unassignGroup(db.db, { ...as(ADMIN), groupId: GROUP })).toEqual({ ok: true, data: { unassigned: true } });
    expect(db.tables.whatsapp_groups![0]).toMatchObject({ matter_id: null, assigned_by: null, assigned_at: null });
    expect(await unassignGroup(db.db, { ...as(ADMIN), groupId: GROUP })).toEqual({ ok: true, data: { unassigned: true } });
    expect(h.audits.map((event) => event.action)).toEqual(["whatsapp.group_assigned", "whatsapp.group_unassigned"]);
    expect(await unassignGroup(db.db, { ...as(OWNER), groupId: OTHER_GROUP })).toMatchObject({ ok: false, kind: "not_found" });
  });
});
