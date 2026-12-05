import { vi } from "vitest";
import { memoryDb, type Row } from "../../../__tests__/helpers/memoryDb";
import type { DbJob } from "../../../lib/dbq/types";
import type { MailboxCredentials, MailboxPort, NewMessage, PollResult } from "../emailIntake.shared";
import { MailboxError } from "../emailIntake.shared";

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ORG = id(100);
export const OTHER_ORG = id(101);
export const PERSONAL_ORG = id(102);
export const OWNER = id(1);
export const ADMIN = id(2);
export const PUPIL = id(3);
export const STRANGER = id(5);
/** A plain member of the firm (not a pupil): may be authorized to connect a personal mailbox. */
export const MEMBER = id(6);
export const MATTER = id(130);
export const PROJECT = id(140);
export const SECOND_MATTER = id(131);
export const SECOND_PROJECT = id(141);

export const GOOD = { host: "imap.firm.mx", port: 993, security: "tls", username: "solicitudes@firm.mx", password: "s3cret app pass" };

export function world(extra: Record<string, Row[]> = {}) {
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
        { org_id: ORG, user_id: MEMBER, role: "member" },
        { org_id: OTHER_ORG, user_id: STRANGER, role: "owner" },
        { org_id: PERSONAL_ORG, user_id: STRANGER, role: "owner" },
      ],
      workspaces: [{ id: id(110), organization_id: ORG }],
      matters: [
        { id: MATTER, workspace_id: id(110), project_id: PROJECT, name: "Iguala Acme", is_retainer: true, visibility: "private", status: "open" },
        { id: SECOND_MATTER, workspace_id: id(110), project_id: SECOND_PROJECT, name: "Iguala Beta", is_retainer: true, visibility: "private", status: "open" },
      ],
      matter_memberships: [
        { matter_id: MATTER, user_id: OWNER, role: "matter_owner", status: "active" },
        { matter_id: SECOND_MATTER, user_id: OWNER, role: "viewer", status: "active" },
        { matter_id: MATTER, user_id: ADMIN, role: "editor", status: "active" },
      ],
      ...extra,
    },
    {},
    { unique: { email_intake_messages: ["org_id", "message_key"], email_intake_rules: ["org_id", "mailbox_user_id", "kind", "pattern"] } },
  );
}

export type FakeServer = MailboxPort & {
  calls: { op: string; credentials: MailboxCredentials }[];
  /** What the next poll answers (or throws). */
  nextPoll: PollResult | MailboxError | null;
  sources: Map<number, Buffer | "tooLarge">;
  probeError: MailboxError | null;
};

/** A mailbox that answers from memory, recording who asked and with what. */
export function fakeServer(): FakeServer {
  const server: FakeServer = {
    calls: [],
    nextPoll: null,
    sources: new Map(),
    probeError: null,
    async probe(credentials) {
      server.calls.push({ op: "probe", credentials });
      if (server.probeError) throw server.probeError;
    },
    async poll(credentials) {
      server.calls.push({ op: "poll", credentials });
      const next = server.nextPoll;
      if (next instanceof MailboxError) throw next;
      if (!next) throw new Error("no poll scripted");
      return next;
    },
    async fetchSource(credentials, message) {
      server.calls.push({ op: "fetch", credentials });
      const source = server.sources.get(message.uid);
      if (source === undefined) return null;
      return source === "tooLarge" ? { tooLarge: true } : { source };
    },
  };
  return server;
}

export const authenticated = (from: string) => [
  { name: "Authentication-Results", value: `mx.firm.mx; dmarc=pass header.from=${from.split("@")[1]}` },
];

export const message = (uid: number, from: string | null, subject: string, extra: Partial<NewMessage> = {}): NewMessage => ({
  uid,
  messageId: `<m${uid}@client.com>`,
  from,
  subject,
  receivedAt: new Date("2026-12-04T15:00:00Z"),
  size: 2000,
  attachmentNames: [],
  headers: from ? authenticated(from) : [],
  ...extra,
});

export const job = (payload: Record<string, unknown>, extra: Partial<DbJob> = {}): DbJob => ({
  id: id(900),
  kind: "x",
  payload,
  status: "running",
  attempts: 1,
  max_attempts: 3,
  run_at: "2026-12-04T00:00:00Z",
  claimed_at: null,
  finished_at: null,
  last_error: null,
  dedupe_key: null,
  result: null,
  created_at: "2026-12-04T00:00:00Z",
  ...extra,
});

export const spy = () => vi.fn();
