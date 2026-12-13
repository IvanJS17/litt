import { donnaRpcs } from "../../../__tests__/helpers/donnaRpcs";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import { createRetainerMatter } from "../../matters/matters.create";
import { createProject } from "../../projects/projects.crud";
import type { Db } from "../../../lib/supabase";
import type { WaGroupInfo, WaHandlers, WaSocket, WaTransport } from "../whatsapp.shared";

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ORG = id(100);
export const OTHER_ORG = id(101);
export const PERSONAL_ORG = id(102);
export const OWNER = id(1);
export const ADMIN = id(2);
export const PUPIL = id(3);
export const LAWYER = id(6);
export const STRANGER = id(5);
export const MATTER = id(130);
export const PROJECT = id(140);
export const OTHER_FIRM_MATTER = id(132);
export const OTHER_FIRM_PROJECT = id(142);
export const NOT_MINE_MATTER = id(131);
export const NOT_MINE_PROJECT = id(141);

/**
 * The two database functions the access verdict asks, answered from the same tables (the SQL itself
 * is covered by the database suites): which of the projects are bound to a private matter the person
 * has no active seat in, and whether a private project has no owner left (never, in these worlds).
 */
const appFunctions = {
  private_matter_denied_project_ids: (args: Record<string, unknown>, tables: Record<string, Row[]>) =>
    ((args.p_project_ids as string[]) ?? []).filter((projectId) => {
      const matter = (tables.matters ?? []).find((row) => row.project_id === projectId && row.visibility === "private");
      if (!matter) return false;
      return !(tables.matter_memberships ?? []).some((seat) => seat.matter_id === matter.id && seat.user_id === args.p_user_id && seat.status === "active");
    }),
  org_item_is_ownerless: () => false,
  // What create_retainer_matter does in SQL (its own database suites cover the SQL): the firm's workspace once, the
  // project's private matter marked as a retainer, and the team's seats. The service in matters.create.ts calls it.
  create_retainer_matter: (args: Record<string, unknown>, tables: Record<string, Row[]>) => {
    const project = (tables.projects ?? []).find((row) => row.id === args.p_project_id)!;
    let workspace = (tables.workspaces ?? []).find((row) => row.organization_id === project.org_id);
    if (!workspace) (tables.workspaces ??= []).push((workspace = { id: crypto.randomUUID(), organization_id: project.org_id }));
    const matterId = crypto.randomUUID();
    (tables.matters ??= []).push({ id: matterId, workspace_id: workspace.id, project_id: project.id, name: project.name, is_retainer: true, visibility: "private", status: "open", created_by: args.p_actor_id });
    for (const member of args.p_team as { user_id: string; role: string }[])
      (tables.matter_memberships ??= []).push({ matter_id: matterId, user_id: member.user_id, role: member.role, status: "active" });
    return { matter_id: matterId };
  },
  // What create_project_with_memory does in SQL: one private project owned by its creator.
  create_project_with_memory: (args: Record<string, unknown>, tables: Record<string, Row[]>) => {
    const row = { id: crypto.randomUUID(), user_id: args.p_user_id, name: args.p_name, org_id: args.p_org_id, visibility: "private", archived_at: null };
    (tables.projects ??= []).push(row);
    return row;
  },
};

/** The clock the fake lease functions read, so a test can let a lease lapse. */
export const clock = { now: 1_800_000_000_000 };

export function world(extra: Record<string, Row[]> = {}) {
  const claim = (args: Record<string, unknown>, tables: Record<string, Row[]>) => {
    const row = (tables.whatsapp_sessions ?? []).find((candidate) => candidate.org_id === args.p_org);
    if (!row) return false;
    const lapsed = !row.lease_holder || !row.lease_expires_at || Date.parse(String(row.lease_expires_at)) < clock.now;
    if (!lapsed && row.lease_holder !== args.p_holder) return false;
    row.lease_holder = args.p_holder;
    row.lease_expires_at = new Date(clock.now + Number(args.p_ttl_seconds) * 1000).toISOString();
    return true;
  };
  const release = (args: Record<string, unknown>, tables: Record<string, Row[]>) => {
    const row = (tables.whatsapp_sessions ?? []).find((candidate) => candidate.org_id === args.p_org);
    if (row && row.lease_holder === args.p_holder) Object.assign(row, { lease_holder: null, lease_expires_at: null });
    return null;
  };
  return memoryDb(
    {
      organizations: [
        { id: ORG, kind: "team" },
        { id: OTHER_ORG, kind: "team" },
        { id: PERSONAL_ORG, kind: "personal" },
      ],
      org_members: [
        { org_id: ORG, user_id: OWNER, role: "owner" },
        { org_id: ORG, user_id: ADMIN, role: "admin" },
        { org_id: ORG, user_id: PUPIL, role: "member" },
        { org_id: ORG, user_id: LAWYER, role: "member" },
        { org_id: OTHER_ORG, user_id: STRANGER, role: "owner" },
        { org_id: PERSONAL_ORG, user_id: STRANGER, role: "owner" },
      ],
      workspaces: [
        { id: id(110), organization_id: ORG },
        { id: id(111), organization_id: OTHER_ORG },
      ],
      projects: [],
      matters: [],
      matter_memberships: [],
      ...extra,
    },
    { whatsapp_claim_session: claim, whatsapp_release_session: release, ...appFunctions, ...donnaRpcs },
    {
      unique: { whatsapp_groups: ["org_id", "group_jid"], whatsapp_messages: ["org_id", "group_jid", "wa_message_id"], whatsapp_donna_replies: ["org_id", "group_jid", "wa_message_id"] },
      uniqueWhenSet: { matter_requests: ["matter_id", "intake_key"] },
      identity: { client_whatsapp_door_events: "seq", client_authorized_events: "seq", client_assistant_cap_events: "seq", client_assistant_events: "seq" },
    },
  );
}

/** What the library would hand over, in tests: a socket that records what it was asked and lets a test speak for WhatsApp. */
export type FakeSocket = WaSocket & {
  handlers: WaHandlers;
  auth: string | null;
  persist: (auth: string) => Promise<void>;
  logoutCalls: number;
  closeCalls: number;
  groups: WaGroupInfo[];
  groupsError: Error | null;
  /** What was sent to a group through `sendQuotedText`. */
  sent: { groupJid: string; text: string; quoted: { id: string; text: string } }[];
};

export function fakeTransport() {
  const sockets: FakeSocket[] = [];
  const transport: WaTransport & { sockets: FakeSocket[]; opened: number; failNext: Error | null } = {
    sockets,
    opened: 0,
    failNext: null,
    async open({ auth, persist, handlers }) {
      transport.opened += 1;
      if (transport.failNext) {
        const error = transport.failNext;
        transport.failNext = null;
        throw error;
      }
      const socket: FakeSocket = {
        handlers,
        auth,
        persist,
        logoutCalls: 0,
        closeCalls: 0,
        groups: [],
        groupsError: null,
        sent: [],
        async sendQuotedText(groupJid, text, quoted) {
          socket.sent.push({ groupJid, text, quoted });
          return `QSENT${socket.sent.length}`;
        },
        async fetchGroups() {
          if (socket.groupsError) throw socket.groupsError;
          return socket.groups;
        },
        async logout() {
          socket.logoutCalls += 1;
        },
        async close() {
          socket.closeCalls += 1;
        },
      };
      sockets.push(socket);
      return socket;
    },
  };
  return transport;
}

export const dbOf = (w: ReturnType<typeof world>): Db => w.db;

/**
 * Projects as the app makes them: through `createProject`, the service behind «new matter», never
 * by inserting rows. A retainer or a succession is a project that later gets a `matters` row for its
 * private team, which is added here the way those flows do it.
 */
export async function seedProjects(db: ReturnType<typeof world>) {
  const make = async (userId: string, name: string, orgId: string, visibility: "organization" | "private") => {
    const created = await createProject(db.db, { userId, name, org_id: orgId, visibility });
    if (!created.ok) throw new Error(`could not create ${name}: ${created.kind}`);
    return (created.project as { id: string }).id;
  };
  // An iguala is made through the service behind «marcar como iguala» (createRetainerMatter), never by inserting rows.
  const team = async (projectId: string, _name: string, seats: [string, string][], extra: Record<string, unknown> = {}) => {
    const made = await createRetainerMatter(db.db, { userId: OWNER, userEmail: null, projectId, team: seats.map(([user_id, role]) => ({ user_id, role })) });
    if (!made.ok) throw new Error(`could not make the iguala: ${made.kind}`);
    Object.assign(db.tables.matters!.find((row) => row.id === made.data.matter_id)!, extra);
    return made.data.matter_id;
  };
  const P = {
    /** The owner's own projects, open to the firm and private. */
    ownerOpen: await make(OWNER, "Asunto abierto del dueño", ORG, "organization"),
    ownerPrivate: await make(OWNER, "Asunto privado del dueño", ORG, "private"),
    /** The admin's own private project, and one the admin did not make, open to the firm. */
    adminPrivate: await make(ADMIN, "Asunto privado de la administradora", ORG, "private"),
    /** Another person's private project: nobody else in the firm sees it. */
    lawyerPrivate: await make(LAWYER, "Asunto privado de la abogada", ORG, "private"),
    /** Another firm's, and an archived one. */
    otherFirm: await make(STRANGER, "Asunto de otro despacho", OTHER_ORG, "organization"),
    archived: await make(OWNER, "Asunto archivado", ORG, "organization"),
    /** Private teams (a retainer): the owner and the admin write; the admin only reads; a closed one. */
    team: await make(OWNER, "Iguala Acme", ORG, "private"),
    viewerTeam: await make(OWNER, "Iguala solo lectura", ORG, "private"),
    closedTeam: await make(OWNER, "Iguala cerrada", ORG, "private"),
  };
  db.tables.projects!.find((row) => row.id === P.archived)!.archived_at = "2026-12-01T00:00:00Z";
  // The admin is shared into the owner's team projects through the Access panel (an override), as a team
  // is: editor on two of them, viewer on the third. The matter seat below is a second, separate condition.
  db.tables.project_org_access_overrides = [
    { project_id: P.team, org_id: ORG, user_id: ADMIN, role: "editor" },
    { project_id: P.viewerTeam, org_id: ORG, user_id: ADMIN, role: "viewer" },
    { project_id: P.closedTeam, org_id: ORG, user_id: ADMIN, role: "editor" },
  ];
  const M = {
    team: await team(P.team, "Iguala Acme", [[OWNER, "matter_owner"], [ADMIN, "editor"]]),
    viewerTeam: await team(P.viewerTeam, "Iguala solo lectura", [[OWNER, "matter_owner"], [ADMIN, "viewer"]]),
    closedTeam: await team(P.closedTeam, "Iguala cerrada", [[OWNER, "matter_owner"], [ADMIN, "editor"]], { status: "closed" }),
  };
  return { P, M };
}
