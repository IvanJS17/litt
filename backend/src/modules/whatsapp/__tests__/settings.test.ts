import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[], gap: null as string | null }));
vi.mock("../../requests/requests.service", () => ({ channelGap: vi.fn(async () => ({ ok: true, data: h.gap })) }));
vi.mock("../../../lib/audit", () => ({
  recordAudit: vi.fn(async (_db: unknown, event: Record<string, unknown>) => void h.audits.push(event)),
  insertAuditEvent: vi.fn(),
}));
import { assignGroup, getQr, getWhatsappStatus, requestGroupRefresh, startLink, unassignGroup, unlink } from "../whatsapp.settings";
import { seal } from "../whatsapp.secrets";
import { ADMIN, LAWYER, ORG, OTHER_ORG, OWNER, PERSONAL_ORG, PUPIL, STRANGER, clock, id, seedProjects, world } from "./world";

const GROUP = id(500);
const OTHER_GROUP = id(501);
let db: ReturnType<typeof world>;
let P: Awaited<ReturnType<typeof seedProjects>>["P"];
let M: Awaited<ReturnType<typeof seedProjects>>["M"];
const as = (userId: string, orgId: unknown = ORG) => ({ userId, userEmail: `${userId}@test.local`, orgId });
const session = () => db.tables.whatsapp_sessions![0]!;

beforeEach(async () => {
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
  ({ P, M } = await seedProjects(db));
  // Creating the seed projects writes project.created; these tests count the audit rows of what they do.
  h.audits = [];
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
      expect(await assignGroup(db.db, { ...as(member), groupId: GROUP, body: { project_id: "00000000-0000-4000-8000-000000000140" } })).toMatchObject({ ok: false, kind: "forbidden" });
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
    expect(await getWhatsappStatus(db.db, as(OWNER))).toEqual({ ok: true, data: { available: false, session: null, groups: [], projects: [] } });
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

  it("shows the name of an assigned matter only to a reader who may use that project", async () => {
    link();
    Object.assign(db.tables.whatsapp_groups![0]!, { project_id: P.ownerOpen, assigned_at: "2026-12-08T00:00:00Z" });
    expect(await getWhatsappStatus(db.db, as(OWNER))).toMatchObject({ data: { groups: [{ project_id: P.ownerOpen, matter_name: "Asunto abierto del dueño" }] } });
    // Another project the admin cannot edit: the assignment is visible, its name is not.
    db.tables.whatsapp_groups![0]!.project_id = P.ownerPrivate;
    expect(await getWhatsappStatus(db.db, as(ADMIN))).toMatchObject({ data: { groups: [{ project_id: P.ownerPrivate, matter_name: null }] } });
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

describe("assigning a group to a matter (a project)", () => {
  const assign = (who: string, projectId: string, groupId = GROUP) => assignGroup(db.db, { ...as(who), groupId, body: { project_id: projectId } });
  const names = async (who: string) => {
    const status = await getWhatsappStatus(db.db, as(who));
    return status.ok ? status.data.projects.map((project) => project.name).sort() : [];
  };
  const refused = { ok: false, kind: "unprocessable", code: "whatsapp_matter_not_eligible" };

  it("the owner sees and assigns the projects the app made for the firm, with no matters row: open to the firm and private of their own", async () => {
    link();
    expect(db.tables.matters!.some((row) => row.project_id === P.ownerOpen || row.project_id === P.ownerPrivate)).toBe(false);
    const listed = await names(OWNER);
    expect(listed).toEqual(expect.arrayContaining(["Asunto abierto del dueño", "Asunto privado del dueño", "Asunto archivado"].filter((name) => name !== "Asunto archivado")));
    for (const project of [P.ownerOpen, P.ownerPrivate]) {
      expect(await assign(OWNER, project)).toEqual({ ok: true, data: { assigned: true } });
      expect(db.tables.whatsapp_groups![0]).toMatchObject({ project_id: project, matter_id: null, assigned_by: OWNER });
    }
  });

  it("an admin edits what is open to the firm and their own, and nothing of anyone else's private", async () => {
    link();
    const listed = await names(ADMIN);
    expect(listed).toContain("Asunto abierto del dueño");
    expect(listed).toContain("Asunto privado de la administradora");
    expect(listed).not.toContain("Asunto privado del dueño");
    expect(listed).not.toContain("Asunto privado de la abogada");
    expect(await assign(ADMIN, P.ownerPrivate)).toMatchObject(refused);
    expect(await assign(ADMIN, P.lawyerPrivate)).toMatchObject(refused);
    expect(await assign(ADMIN, P.adminPrivate)).toEqual({ ok: true, data: { assigned: true } });
  });

  it("a person who may only read a project does not see it and cannot assign it", async () => {
    link();
    const before = await names(ADMIN);
    expect(before).toContain("Asunto abierto del dueño");
    db.tables.project_org_access_overrides!.push({ project_id: P.ownerOpen, org_id: ORG, user_id: ADMIN, role: "viewer" });
    // Exactly the same list, minus that one project: nothing else moves with the override.
    expect(await names(ADMIN)).toEqual(before.filter((name) => name !== "Asunto abierto del dueño"));
    expect(await assign(ADMIN, P.ownerOpen)).toMatchObject(refused);
    db.tables.project_org_access_overrides![db.tables.project_org_access_overrides!.length - 1]!.role = "deny";
    expect(await assign(ADMIN, P.ownerOpen)).toMatchObject(refused);
    expect(db.tables.whatsapp_groups![0]!.project_id ?? null).toBeNull();
  });

  it("another firm's project and an archived one are neither listed nor accepted", async () => {
    link();
    for (const who of [OWNER, ADMIN]) {
      const listed = await names(who);
      expect(listed).not.toContain("Asunto de otro despacho");
      expect(listed).not.toContain("Asunto archivado");
    }
    expect(await assign(OWNER, P.otherFirm)).toMatchObject(refused);
    expect(await assign(OWNER, P.archived)).toMatchObject(refused);
    expect(await assign(OWNER, id(999))).toMatchObject(refused);
    expect(db.tables.whatsapp_groups![0]!.project_id ?? null).toBeNull();
    expect(h.audits).toEqual([]);
  });

  it("a project with a private team needs a writing seat in its matter: editors yes, a viewer, a stranger and a closed matter no", async () => {
    link();
    expect(await names(OWNER)).toEqual(expect.arrayContaining(["Iguala Acme"]));
    expect(await names(OWNER)).not.toContain("Iguala cerrada");
    expect(await names(ADMIN)).toContain("Iguala Acme");
    expect(await names(ADMIN)).not.toContain("Iguala solo lectura");
    expect(await names(ADMIN)).not.toContain("Iguala cerrada");
    expect(await assign(ADMIN, P.team)).toEqual({ ok: true, data: { assigned: true } });
    // The matter is recorded next to the project when there is one.
    expect(db.tables.whatsapp_groups![0]).toMatchObject({ project_id: P.team, matter_id: M.team });
    expect(await assign(ADMIN, P.viewerTeam)).toMatchObject(refused);
    expect(await assign(OWNER, P.closedTeam)).toMatchObject(refused);
    // Someone with no seat at all does not even have the project.
    db.tables.matter_memberships = db.tables.matter_memberships!.filter((seat) => !(seat.matter_id === M.team && seat.user_id === ADMIN));
    expect(await names(ADMIN)).not.toContain("Iguala Acme");
    expect(await assign(ADMIN, P.team)).toMatchObject(refused);
  });

  it("the page lists exactly what the backend accepts, for every person and every project of the world", async () => {
    link();
    const every = db.tables.projects!.map((row) => row.id as string);
    for (const who of [OWNER, ADMIN]) {
      const status = await getWhatsappStatus(db.db, as(who));
      const listed = new Set(status.ok ? status.data.projects.map((project) => project.project_id) : []);
      expect(listed.size).toBeGreaterThan(1);
      for (const projectId of every) {
        db.tables.whatsapp_groups![0]!.project_id = null;
        const answer = await assign(who, projectId);
        expect(answer.ok, `${who} -> ${projectId}`).toBe(listed.has(projectId));
      }
    }
  });

  it("a group has one project: assigning again replaces it, and the audit shows the earlier one, with ids only", async () => {
    link();
    await assign(OWNER, P.ownerOpen);
    await assign(OWNER, P.ownerPrivate);
    expect(db.tables.whatsapp_groups![0]!.project_id).toBe(P.ownerPrivate);
    expect(h.audits).toEqual([
      expect.objectContaining({ action: "whatsapp.group_assigned", userId: OWNER, orgId: ORG, projectId: P.ownerOpen, detail: { org_id: ORG, group_id: GROUP, project_id: P.ownerOpen, previous_project_id: null } }),
      expect.objectContaining({ detail: { org_id: ORG, group_id: GROUP, project_id: P.ownerPrivate, previous_project_id: P.ownerOpen } }),
    ]);
    expect(JSON.stringify(h.audits)).not.toMatch(/Acme|1@g\.us|dueño/);
  });

  it("refuses a group of another firm, a made-up id and a body with no project", async () => {
    link();
    expect(await assign(OWNER, P.ownerOpen, OTHER_GROUP)).toMatchObject({ ok: false, kind: "not_found" });
    expect(await assign(OWNER, P.ownerOpen, "nope")).toMatchObject({ ok: false, kind: "not_found" });
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: {} })).toMatchObject({ ok: false, kind: "validation" });
    expect(await assignGroup(db.db, { ...as(OWNER), groupId: GROUP, body: null })).toMatchObject({ ok: false, kind: "validation" });
    expect(db.tables.whatsapp_groups!.every((group) => (group.project_id ?? null) === null)).toBe(true);
  });

  it("unassigning makes the group ignored again, and is recorded once", async () => {
    link();
    await assign(OWNER, P.team);
    expect(await unassignGroup(db.db, { ...as(ADMIN), groupId: GROUP })).toEqual({ ok: true, data: { unassigned: true } });
    expect(db.tables.whatsapp_groups![0]).toMatchObject({ project_id: null, matter_id: null, assigned_by: null, assigned_at: null });
    expect(await unassignGroup(db.db, { ...as(ADMIN), groupId: GROUP })).toEqual({ ok: true, data: { unassigned: true } });
    expect(h.audits.map((event) => event.action)).toEqual(["whatsapp.group_assigned", "whatsapp.group_unassigned"]);
    expect(await unassignGroup(db.db, { ...as(OWNER), groupId: OTHER_GROUP })).toMatchObject({ ok: false, kind: "not_found" });
  });
});

describe("what the page shows about the messages", () => {
  it("each group's last message time, and why Donna cannot read an iguala's group (never for another matter)", async () => {
    link();
    db.tables.whatsapp_groups![0]!.project_id = P.team;
    db.tables.whatsapp_groups![0]!.last_message_at = "2026-12-08T18:30:00Z";
    db.tables.whatsapp_groups!.push({ id: id(502), org_id: ORG, group_jid: "2@g.us", subject: "Otro", participant_count: 2, project_id: P.ownerOpen, matter_id: null });
    h.gap = "donna_model_missing";
    const status = await getWhatsappStatus(db.db, as(OWNER));
    if (!status.ok) throw new Error("status failed");
    const byName = Object.fromEntries(status.data.groups.map((group) => [group.subject, group]));
    expect(byName.Acme).toMatchObject({ last_message_at: "2026-12-08T18:30:00Z", donna_not_run: "donna_model_missing" });
    expect(byName.Otro).toMatchObject({ last_message_at: null, donna_not_run: null });
    h.gap = null;
    const ready = await getWhatsappStatus(db.db, as(OWNER));
    expect(ready.ok && ready.data.groups.every((group) => group.donna_not_run === null)).toBe(true);
  });
});
