/**
 * The process that holds the WhatsApp connections (docs/whatsapp.md). One
 * process manages every linked firm, and a firm has one live socket at a time:
 * a socket is opened only by the process that holds the firm's lease in the
 * database (`whatsapp_claim_session`), which it renews on every pass and which
 * lapses on its own if the process dies.
 *
 * It runs outside the API process (`src/whatsapp.ts`). The API and this process
 * talk only through the `whatsapp_sessions` row: the API asks to link (a new
 * row), reads the status and the code, and asks to unlink (`wanted = false`);
 * this process does the connecting and writes what happened.
 *
 * Everything that needs the WhatsApp library goes through `WaTransport`; tests
 * use a fake one and drive `tick()` by hand.
 */

import { recordAudit } from "../../lib/audit";
import { reportError } from "../../lib/observability/report";
import type { Db } from "../../lib/supabase";
import { removeGroup, syncGroups, upsertGroups } from "./whatsapp.groups";
import type { Ingest } from "./whatsapp.ingest";
import { open as openSealed, seal } from "./whatsapp.secrets";
import {
  DEFAULT_MAX_SESSIONS,
  GROUP_REQUEST_MIN_MS,
  GROUP_RESYNC_MS,
  GROUP_RETRY_MAX_MS,
  GROUP_RETRY_MIN_MS,
  LEASE_TTL_SECONDS,
  MAX_QR_ROUNDS,
  QR_TTL_MS,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  SEEN_INTERVAL_MS,
  TICK_INTERVAL_MS,
  type SessionRow,
  type WaConnectionUpdate,
  type WaGroupInfo,
  type WaIncoming,
  type WaSocket,
  type WaTransport,
} from "./whatsapp.shared";

export type ManagerDeps = {
  db: Db;
  transport: WaTransport;
  ingest: Ingest;
  /** Names this process in the lease. */
  holder: string;
  now?: () => number;
  random?: () => number;
  maxSessions?: number;
};

type Live = {
  socket: WaSocket | null;
  /** Events of an older socket of the same firm are ignored. */
  generation: number;
  qrRounds: number;
  attempts: number;
  retryAt: number;
  linkedBy: string;
  /** The number has been linked before (the first connection is what is audited). */
  linked: boolean;
  /** The connection is open now (the library says so); a socket that is still pairing or reconnecting sends nothing. */
  connected: boolean;
  seenAt: number;
  /** When the groups were last read, when they are due again, how many reads in a row failed, and the last request from the page that was served. */
  groupsAt: number;
  groupsDue: number;
  groupsFailures: number;
  groupsServed: number;
  persisting: Promise<void>;
  /** What the socket reports is handled one event at a time, in the order it came. */
  events: Promise<void>;
};

const COLUMNS =
  "org_id, status, closed_reason, last_error, wanted, creds_encrypted, creds_iv, creds_tag, qr_encrypted, qr_iv, qr_tag, qr_expires_at, account_tail, linked_by, linked_at, last_seen_at, closed_at, lease_holder, lease_expires_at, groups_requested_at";

// What WhatsApp says when it ends a connection (the library's DisconnectReason).
const LOGGED_OUT = 401;
const FORBIDDEN = 403;
const TIMED_OUT = 408;
const MULTIDEVICE_MISMATCH = 411;
const BAD_SESSION = 500;
const RESTART_REQUIRED = 515;

/** The last four digits of the number in a WhatsApp id (`5215512345678:12@s.whatsapp.net`). */
export function accountTail(jid: string | null): string | null {
  if (!jid) return null;
  const digits = jid.split("@")[0]?.split(":")[0]?.replace(/\D/g, "") ?? "";
  return digits.length >= 4 ? digits.slice(-4) : null;
}

export class WhatsappManager {
  private readonly live = new Map<string, Live>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private ticking: Promise<void> | null = null;

  constructor(private readonly deps: ManagerDeps) {}

  private now = () => (this.deps.now ?? Date.now)();
  private random = () => (this.deps.random ?? Math.random)();
  private get db() {
    return this.deps.db;
  }

  /** Whether this process holds a connected socket for the firm now: the only place an approved answer can be sent from. */
  canSend(orgId: string): boolean {
    const live = this.live.get(orgId);
    return !!live && !!live.socket && live.connected;
  }

  /** Sends text to a group of the firm through its connected socket, quoting a message of the group. Throws when it is not connected. */
  async sendToGroup(orgId: string, groupJid: string, text: string, quoted: { id: string; text: string }): Promise<string | null> {
    const live = this.live.get(orgId);
    if (!live?.socket || !live.connected) throw new Error("The firm's WhatsApp is not connected in this process");
    return live.socket.sendQuotedText(groupJid, text, quoted);
  }

  /** The firms this process has a socket (or a pending reconnect) for. */
  liveOrgs(): string[] {
    return [...this.live.keys()];
  }

  start(): void {
    const loop = () => {
      if (this.stopped) return;
      this.ticking = this.tick()
        .catch((error) => void reportError(error, { tags: { component: "whatsapp-worker" } }))
        .finally(() => {
          this.ticking = null;
          if (!this.stopped) this.timer = setTimeout(loop, TICK_INTERVAL_MS);
        });
    };
    loop();
  }

  /** Ends every connection without logging any device out, and gives the leases back. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.ticking;
    for (const orgId of [...this.live.keys()]) await this.dropLocal(orgId, { release: true });
  }

  /** One pass over every session. Errors of one firm do not stop the others. */
  async tick(): Promise<void> {
    const { data, error } = await this.db.from("whatsapp_sessions").select(COLUMNS).limit(1000);
    if (error) throw error;
    const rows = (data ?? []) as unknown as SessionRow[];
    const known = new Set(rows.map((row) => row.org_id));
    for (const orgId of [...this.live.keys()]) if (!known.has(orgId)) await this.dropLocal(orgId, { release: false });
    for (const row of rows) {
      try {
        await this.visit(row);
      } catch (visitError) {
        reportError(visitError, { tags: { component: "whatsapp-worker" } });
      }
    }
  }

  // ---- One session per pass -------------------------------------------------

  private async visit(row: SessionRow): Promise<void> {
    const live = this.live.get(row.org_id);
    if (!row.wanted) return this.finishUnlink(row, live);
    if (live) return this.keepAlive(row, live);
    return this.maybeOpen(row);
  }

  private async claim(orgId: string): Promise<boolean> {
    const { data, error } = await this.db.rpc("whatsapp_claim_session", {
      p_org: orgId,
      p_holder: this.deps.holder,
      p_ttl_seconds: LEASE_TTL_SECONDS,
    });
    if (error) throw error;
    return data === true;
  }

  private async release(orgId: string): Promise<void> {
    const { error } = await this.db.rpc("whatsapp_release_session", { p_org: orgId, p_holder: this.deps.holder });
    if (error) throw error;
  }

  /** The firm unlinked: log the device out if this process holds the socket, then delete the row. */
  private async finishUnlink(row: SessionRow, live: Live | undefined): Promise<void> {
    if (live) {
      try {
        await live.socket?.logout();
      } catch {
        // The connection may already be gone; the credentials are deleted either way.
      }
      await this.dropLocal(row.org_id, { release: false });
    } else if (!(await this.claim(row.org_id))) return;
    const { error } = await this.db.from("whatsapp_sessions").delete().eq("org_id", row.org_id).eq("wanted", false);
    if (error) throw error;
  }

  private async keepAlive(row: SessionRow, live: Live): Promise<void> {
    if (!(await this.claim(row.org_id))) {
      // Another process holds the firm now: stop at once, never log out.
      await this.dropLocal(row.org_id, { release: false });
      return;
    }
    const now = this.now();
    if (!live.socket) {
      if (now >= live.retryAt && row.status !== "closed") await this.openSocket(row, live);
      return;
    }
    if (row.status === "connected" && now - live.seenAt >= SEEN_INTERVAL_MS) {
      live.seenAt = now;
      await this.patch(row.org_id, { last_seen_at: new Date(now).toISOString() });
    }
    if (row.status === "connected") {
      const asked = row.groups_requested_at ? Date.parse(row.groups_requested_at) : 0;
      const wanted = asked > live.groupsServed && now - live.groupsAt >= GROUP_REQUEST_MIN_MS;
      if (now >= live.groupsDue || wanted) {
        if (wanted) live.groupsServed = asked;
        await this.resyncGroups(row.org_id, live);
      }
    }
  }

  private async maybeOpen(row: SessionRow): Promise<void> {
    if (row.status === "closed") return;
    // A code that was never scanned waits for the person to ask for another one.
    if (row.status === "disconnected" && row.last_error === "qr_expired" && !row.creds_encrypted) return;
    if (this.live.size >= (this.deps.maxSessions ?? DEFAULT_MAX_SESSIONS)) return;
    if (!(await this.claim(row.org_id))) return;
    const live: Live = {
      socket: null,
      generation: 0,
      qrRounds: 0,
      attempts: 0,
      retryAt: 0,
      linkedBy: row.linked_by,
      linked: row.linked_at !== null,
      connected: false,
      seenAt: 0,
      groupsAt: 0,
      groupsDue: 0,
      groupsFailures: 0,
      groupsServed: 0,
      persisting: Promise.resolve(),
      events: Promise.resolve(),
    };
    this.live.set(row.org_id, live);
    await this.openSocket(row, live);
  }

  // ---- The socket -------------------------------------------------------------

  private async openSocket(row: SessionRow, live: Live): Promise<void> {
    const orgId = row.org_id;
    let auth: string | null = null;
    if (row.creds_encrypted) {
      auth = openSealed({ encrypted: row.creds_encrypted, iv: row.creds_iv, tag: row.creds_tag });
      // The key that sealed it is not the one configured now: the session cannot be used.
      if (auth === null) return this.closeSession(orgId, live, "other");
    }
    const generation = ++live.generation;
    const current = () => this.live.get(orgId) === live && live.generation === generation;
    try {
      live.socket = await this.deps.transport.open({
        auth,
        persist: (text) => this.persist(orgId, live, text),
        handlers: {
          onConnection: (update) => {
            if (!current()) return;
            live.events = live.events.then(() => (current() ? this.onConnection(orgId, live, update) : undefined)).catch((error) => this.fail(error));
          },
          onMessage: (message: WaIncoming) => current() && void this.deps.ingest.handle(orgId, message).catch((error) => this.fail(error)),
          onGroups: (groups: WaGroupInfo[]) => current() && void upsertGroups(this.db, orgId, groups, new Date(this.now())).catch((error) => this.fail(error)),
          onGroupRemoved: (jid: string) => current() && void this.onGroupRemoved(orgId, live, jid).catch((error) => this.fail(error)),
        },
      });
    } catch (error) {
      live.socket = null;
      this.fail(error);
      await this.backoff(orgId, live);
    }
  }

  private fail(error: unknown): void {
    reportError(error, { tags: { component: "whatsapp-worker" } });
  }

  private async onConnection(orgId: string, live: Live, update: WaConnectionUpdate): Promise<void> {
    if (update.kind === "qr") return this.showQr(orgId, update.qr);
    if (update.kind === "open") return this.onOpen(orgId, live, update.accountJid);
    return this.onClose(orgId, live, update.statusCode);
  }

  private async showQr(orgId: string, qr: string): Promise<void> {
    const sealed = seal(qr);
    // Without the key the code cannot be kept; it is not kept in clear.
    if (!sealed) return;
    await this.patch(orgId, {
      status: "waiting_qr",
      last_error: null,
      qr_encrypted: sealed.encrypted,
      qr_iv: sealed.iv,
      qr_tag: sealed.tag,
      qr_expires_at: new Date(this.now() + QR_TTL_MS).toISOString(),
    });
  }

  private async onOpen(orgId: string, live: Live, accountJid: string | null): Promise<void> {
    const now = new Date(this.now()).toISOString();
    const firstLink = !live.linked;
    live.linked = true;
    live.connected = true;
    live.attempts = 0;
    live.qrRounds = 0;
    live.seenAt = this.now();
    await this.patch(orgId, {
      status: "connected",
      closed_reason: null,
      closed_at: null,
      last_error: null,
      qr_encrypted: null,
      qr_iv: null,
      qr_tag: null,
      qr_expires_at: null,
      account_tail: accountTail(accountJid),
      ...(firstLink ? { linked_at: now } : {}),
      last_seen_at: now,
    });
    if (firstLink)
      await recordAudit(this.db, {
        userId: live.linkedBy,
        orgId,
        action: "whatsapp.linked",
        surface: "organization",
        detail: { org_id: orgId },
      });
    await this.resyncGroups(orgId, live);
  }

  private async onClose(orgId: string, live: Live, code: number | null): Promise<void> {
    live.socket = null;
    live.connected = false;
    if (code === LOGGED_OUT) return this.closeSession(orgId, live, "logged_out");
    if (code === FORBIDDEN) return this.closeSession(orgId, live, "banned");
    if (code === BAD_SESSION || code === MULTIDEVICE_MISMATCH) return this.closeSession(orgId, live, "other");
    if (code === RESTART_REQUIRED) {
      // WhatsApp asks for a new connection right after pairing: not a failure.
      live.retryAt = this.now();
      return this.reopen(orgId, live);
    }
    if (!live.linked && code === TIMED_OUT) {
      live.qrRounds += 1;
      if (live.qrRounds >= MAX_QR_ROUNDS) {
        await this.patch(orgId, { status: "disconnected", last_error: "qr_expired", qr_encrypted: null, qr_iv: null, qr_tag: null, qr_expires_at: null });
        await this.dropLocal(orgId, { release: true });
        return;
      }
      live.retryAt = this.now();
      return this.reopen(orgId, live);
    }
    await this.backoff(orgId, live);
  }

  /** Opens the firm's socket again with what the row holds now (the credentials are written as pairing completes). */
  private async reopen(orgId: string, live: Live): Promise<void> {
    await live.persisting;
    const { data, error } = await this.db.from("whatsapp_sessions").select(COLUMNS).eq("org_id", orgId).maybeSingle();
    if (error) throw error;
    const row = data as unknown as SessionRow | null;
    if (!row || !row.wanted || row.status === "closed") return this.dropLocal(orgId, { release: true });
    await this.openSocket(row, live);
  }

  /** Waits longer after each failure (a few seconds, up to five minutes), and tells the person it is reconnecting. */
  private async backoff(orgId: string, live: Live): Promise<void> {
    live.attempts += 1;
    const wait = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (live.attempts - 1));
    live.retryAt = this.now() + Math.round(wait * (0.5 + this.random() / 2));
    live.socket = null;
    await this.patch(orgId, { status: "disconnected", last_error: "connection" });
  }

  /** WhatsApp ended the session (the person removed the device, or the number was blocked): nothing is kept. */
  private async closeSession(orgId: string, live: Live, reason: "logged_out" | "banned" | "other"): Promise<void> {
    const now = new Date(this.now()).toISOString();
    await this.dropLocal(orgId, { release: false });
    await this.patch(orgId, {
      status: "closed",
      closed_reason: reason,
      closed_at: now,
      last_error: null,
      creds_encrypted: null,
      creds_iv: null,
      creds_tag: null,
      qr_encrypted: null,
      qr_iv: null,
      qr_tag: null,
      qr_expires_at: null,
      lease_holder: null,
      lease_expires_at: null,
    });
    await recordAudit(this.db, {
      userId: live.linkedBy,
      orgId,
      action: "whatsapp.session_closed",
      surface: "organization",
      detail: { org_id: orgId, reason },
    });
  }

  private async onGroupRemoved(orgId: string, live: Live, jid: string): Promise<void> {
    const { lostAssigned } = await removeGroup(this.db, orgId, jid);
    this.deps.ingest.forget(orgId);
    if (lostAssigned) await this.auditGroupLost(orgId, live, lostAssigned);
  }

  private async resyncGroups(orgId: string, live: Live): Promise<void> {
    live.groupsAt = this.now();
    if (!live.socket) return;
    let groups: WaGroupInfo[];
    try {
      groups = await live.socket.fetchGroups();
    } catch (error) {
      // Nothing is deleted on a failed read. It is tried again in minutes, waiting longer each time, so a rate limit can pass.
      live.groupsFailures += 1;
      live.groupsDue = live.groupsAt + Math.min(GROUP_RETRY_MIN_MS * 2 ** (live.groupsFailures - 1), GROUP_RETRY_MAX_MS);
      this.fail(error);
      return;
    }
    live.groupsFailures = 0;
    live.groupsDue = live.groupsAt + GROUP_RESYNC_MS;
    const { lostAssigned } = await syncGroups(this.db, orgId, groups, new Date(this.now()));
    this.deps.ingest.forget(orgId);
    for (const id of lostAssigned) await this.auditGroupLost(orgId, live, id);
  }

  private async auditGroupLost(orgId: string, live: Live, groupId: string): Promise<void> {
    await recordAudit(this.db, {
      userId: live.linkedBy,
      orgId,
      action: "whatsapp.group_unassigned",
      surface: "organization",
      detail: { org_id: orgId, group_id: groupId, by: "number_left_group" },
    });
  }

  // ---- Storage ------------------------------------------------------------------

  /** Saves the session the library changed, encrypted; one write at a time per firm, never after an unlink. */
  private persist(orgId: string, live: Live, text: string): Promise<void> {
    const write = live.persisting.then(async () => {
      const sealed = seal(text);
      if (!sealed) throw new Error("The WhatsApp session cannot be saved: the encryption key is not configured.");
      const { error } = await this.db
        .from("whatsapp_sessions")
        .update({ creds_encrypted: sealed.encrypted, creds_iv: sealed.iv, creds_tag: sealed.tag, updated_at: new Date(this.now()).toISOString() })
        .eq("org_id", orgId)
        .eq("wanted", true)
        .neq("status", "closed");
      if (error) throw error;
    });
    live.persisting = write.catch(() => {});
    return write;
  }

  private async patch(orgId: string, values: Record<string, unknown>): Promise<void> {
    const { error } = await this.db
      .from("whatsapp_sessions")
      .update({ ...values, updated_at: new Date(this.now()).toISOString() })
      .eq("org_id", orgId)
      .eq("wanted", true);
    if (error) throw error;
  }

  /** Forgets the firm's socket here: ends it without logging out, and gives the lease back if asked. */
  private async dropLocal(orgId: string, options: { release: boolean }): Promise<void> {
    const live = this.live.get(orgId);
    this.live.delete(orgId);
    if (live) {
      live.generation += 1;
      try {
        await live.socket?.close();
      } catch {
        // Closing a connection that is already gone changes nothing.
      }
      live.socket = null;
      await live.persisting;
    }
    if (options.release) await this.release(orgId).catch((error) => this.fail(error));
  }
}
