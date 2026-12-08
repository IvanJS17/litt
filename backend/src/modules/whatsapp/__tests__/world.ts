import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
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
/** Matters that are not retainers: a private one the owner and the admin belong to, a public one the admin edits, one nobody here belongs to, one closed. */
export const LITIGATION = id(133);
export const LITIGATION_PROJECT = id(143);
export const PUBLIC_MATTER = id(134);
export const PUBLIC_PROJECT = id(144);
export const HIDDEN_MATTER = id(135);
export const HIDDEN_PROJECT = id(145);
export const CLOSED_MATTER = id(136);
export const CLOSED_PROJECT = id(146);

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
      projects: [
        { id: PROJECT, org_id: ORG, archived_at: null },
        { id: NOT_MINE_PROJECT, org_id: ORG, archived_at: null },
        { id: OTHER_FIRM_PROJECT, org_id: OTHER_ORG, archived_at: null },
        { id: LITIGATION_PROJECT, org_id: ORG, archived_at: null },
        { id: PUBLIC_PROJECT, org_id: ORG, archived_at: null },
        { id: HIDDEN_PROJECT, org_id: ORG, archived_at: null },
        { id: CLOSED_PROJECT, org_id: ORG, archived_at: null },
      ],
      workspaces: [
        { id: id(110), organization_id: ORG },
        { id: id(111), organization_id: OTHER_ORG },
      ],
      matters: [
        { id: MATTER, workspace_id: id(110), project_id: PROJECT, name: "Iguala Acme", is_retainer: true, visibility: "private", status: "open" },
        { id: NOT_MINE_MATTER, workspace_id: id(110), project_id: NOT_MINE_PROJECT, name: "Iguala Privada", is_retainer: true, visibility: "private", status: "open" },
        { id: OTHER_FIRM_MATTER, workspace_id: id(111), project_id: OTHER_FIRM_PROJECT, name: "Iguala Ajena", is_retainer: true, visibility: "private", status: "open" },
        { id: LITIGATION, workspace_id: id(110), project_id: LITIGATION_PROJECT, name: "Litigio Acme", is_retainer: false, visibility: "private", status: "open" },
        { id: PUBLIC_MATTER, workspace_id: id(110), project_id: PUBLIC_PROJECT, name: "Asunto del despacho", is_retainer: false, visibility: "public", status: "open" },
        { id: HIDDEN_MATTER, workspace_id: id(110), project_id: HIDDEN_PROJECT, name: "Litigio Reservado", is_retainer: false, visibility: "private", status: "open" },
        { id: CLOSED_MATTER, workspace_id: id(110), project_id: CLOSED_PROJECT, name: "Litigio Cerrado", is_retainer: false, visibility: "private", status: "closed" },
      ],
      matter_memberships: [
        { matter_id: MATTER, user_id: OWNER, role: "matter_owner", status: "active" },
        { matter_id: MATTER, user_id: ADMIN, role: "editor", status: "active" },
        { matter_id: NOT_MINE_MATTER, user_id: ADMIN, role: "viewer", status: "active" },
        { matter_id: OTHER_FIRM_MATTER, user_id: OWNER, role: "matter_owner", status: "active" },
        { matter_id: LITIGATION, user_id: OWNER, role: "matter_owner", status: "active" },
        { matter_id: LITIGATION, user_id: ADMIN, role: "editor", status: "active" },
        { matter_id: PUBLIC_MATTER, user_id: ADMIN, role: "editor", status: "active" },
        { matter_id: HIDDEN_MATTER, user_id: LAWYER, role: "matter_owner", status: "active" },
        { matter_id: CLOSED_MATTER, user_id: OWNER, role: "matter_owner", status: "active" },
      ],
      ...extra,
    },
    { whatsapp_claim_session: claim, whatsapp_release_session: release },
    { unique: { whatsapp_groups: ["org_id", "group_jid"] } },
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
