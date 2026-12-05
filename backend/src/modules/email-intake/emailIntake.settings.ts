/**
 * The firm's mailbox and its routing rules, as an owner or admin manages them
 * (docs/email-intake.md). One mailbox per firm. Every change is recorded in
 * `audit_events` with ids and settings only: never the password, never a
 * message.
 */

import type {
  EmailIntakeMailbox,
  EmailIntakeMatter,
  EmailIntakeRule,
  EmailIntakeRuleKind,
  EmailIntakeSettings,
  EmailIntakeTestResult,
} from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { checkIntakeTarget } from "../requests/requests.service";
import { orgManager, type Actor } from "./emailIntake.access";
import { BlockedHostError, imapMailbox } from "./emailIntake.imap";
import { mailboxTable, ofMailbox, ofScope, type Scope } from "./emailIntake.scope";
import { sealPassword } from "./emailIntake.secrets";
import {
  INVALID_MAILBOX_CODE,
  MAILBOX_AUTH_CODE,
  MAILBOX_BLOCKED_CODE,
  MAILBOX_CONNECT_CODE,
  MAILBOX_FOLDER_CODE,
  MAILBOX_NOT_CONNECTED_CODE,
  MAILBOX_TLS_CODE,
  MAILBOX_UNAVAILABLE_CODE,
  MATTER_NOT_ELIGIBLE_CODE,
  MailboxError,
  MAX_RULES_PER_ORG,
  normalizePattern,
  parseMailboxSettings,
  RULE_EXISTS_CODE,
  RULE_LIMIT_CODE,
  TEST_TOO_SOON_CODE,
  type MailboxPort,
  type MailboxSettings,
} from "./emailIntake.shared";

export type SettingsDeps = { port?: MailboxPort; now?: () => number };

const UNIQUE_VIOLATION = "23505";
const NOT_FOUND = "Not found";
/** A person may try the connection once in this long, per firm. */
const TEST_COOLDOWN_MS = 5_000;
const lastTest = new Map<string, number>();

const MAILBOX_COLUMNS = "host, port, security, username, authserv_id, status, last_error, last_polled_at, connected_at";

export function toMailbox(row: Record<string, unknown>): EmailIntakeMailbox {
  return {
    host: String(row.host),
    port: Number(row.port),
    security: row.security === "starttls" ? "starttls" : "tls",
    username: String(row.username),
    authserv_id: String(row.authserv_id),
    status: row.status === "error" ? "error" : "active",
    last_error: (row.last_error as EmailIntakeMailbox["last_error"]) ?? null,
    last_polled_at: (row.last_polled_at as string | null) ?? null,
    connected_at: String(row.connected_at),
  };
}

/** A failure of the mailbox as the sentence code a person can act on. */
function mailboxFailure(error: unknown): ReturnType<typeof failure> | { ok: false; kind: "error"; error: unknown } {
  if (error instanceof BlockedHostError)
    return failure("validation", "That server cannot be used: it is not a public mail server.", MAILBOX_BLOCKED_CODE);
  if (error instanceof MailboxError) {
    if (error.code === "auth") return failure("unprocessable", "The mail server refused the user or the password.", MAILBOX_AUTH_CODE);
    if (error.code === "tls") return failure("unprocessable", "The server's certificate could not be verified.", MAILBOX_TLS_CODE);
    if (error.code === "folder") return failure("unprocessable", "The folder does not exist in that mailbox.", MAILBOX_FOLDER_CODE);
    if (error.code === "connect") return failure("unprocessable", "The mail server could not be reached.", MAILBOX_CONNECT_CODE);
  }
  return internalFailure(error);
}

/**
 * The firm's rules. A private matter's name is shown only to a reader who can
 * open it (`readable`): the firm's other owners and admins see the rule, and
 * not what the matter is called.
 */
export async function loadRules(db: Db, scope: Scope, readable: Map<string, EmailIntakeMatter>): Promise<ServiceResult<EmailIntakeRule[]>> {
  const { data, error } = await ofScope(db.from("email_intake_rules").select("id, kind, pattern, matter_id, direct, created_at"), scope)
    .order("created_at", { ascending: true })
    .limit(MAX_RULES_PER_ORG);
  if (error) return internalFailure(error);
  const rows = (data ?? []) as unknown as {
    id: string;
    kind: EmailIntakeRuleKind;
    pattern: string;
    matter_id: string;
    direct: boolean | null;
    created_at: string;
  }[];
  return ok(
    rows.map((row) => {
      const matter = readable.get(row.matter_id);
      return {
        id: row.id,
        kind: row.kind,
        pattern: row.pattern,
        project_id: matter?.project_id ?? null,
        matter_id: row.matter_id,
        matter_name: matter?.name ?? null,
        direct: row.direct === true,
        created_at: row.created_at,
      };
    }),
  );
}

export async function getEmailIntakeSettings(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakeSettings>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  const { data, error } = await db.from("email_intake_mailboxes").select(MAILBOX_COLUMNS).eq("org_id", who.data.orgId).maybeSingle();
  if (error) return internalFailure(error);
  const matters = await listIntakeMatters(db, actor);
  if (!matters.ok) return matters;
  const rules = await loadRules(db, { orgId: who.data.orgId, userId: null }, new Map(matters.data.map((matter) => [matter.matter_id, matter])));
  if (!rules.ok) return rules;
  return ok({ mailbox: data ? toMailbox(data as Record<string, unknown>) : null, rules: rules.data });
}

/** Tries the connection and the inbox, saving nothing. */
export async function testMailbox(
  db: Db,
  actor: Actor & { body: unknown },
  deps: SettingsDeps = {},
): Promise<ServiceResult<EmailIntakeTestResult>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  const parsed = parseMailboxSettings(actor.body);
  if (!parsed.ok) return failure("validation", parsed.detail, INVALID_MAILBOX_CODE);
  const now = (deps.now ?? Date.now)();
  const last = lastTest.get(who.data.orgId);
  if (last !== undefined && now - last < TEST_COOLDOWN_MS)
    return failure("conflict", "Wait a few seconds before testing the connection again.", TEST_TOO_SOON_CODE);
  lastTest.set(who.data.orgId, now);
  const { authservId: _authservId, ...credentials } = parsed.value;
  try {
    await (deps.port ?? imapMailbox).probe(credentials);
    return ok({ ok: true });
  } catch (error) {
    return mailboxFailure(error);
  }
}

/**
 * Connects (or replaces) a mailbox: the firm's, or one authorized person's.
 * The connection is tried first: a mailbox that does not work is not saved.
 * Mail that is already in the inbox is never read: the first poll only marks
 * where "new" starts.
 */
export async function saveMailbox(
  db: Db,
  scope: Scope,
  actor: Actor & { body: unknown },
  deps: SettingsDeps = {},
): Promise<ServiceResult<EmailIntakeMailbox>> {
  const parsed = parseMailboxSettings(actor.body);
  if (!parsed.ok) return failure("validation", parsed.detail, INVALID_MAILBOX_CODE);
  const settings: MailboxSettings = parsed.value;
  const sealed = sealPassword(settings.password);
  if (!sealed) return failure("unavailable", "The mailbox cannot be saved right now.", MAILBOX_UNAVAILABLE_CODE);
  const { authservId, ...credentials } = settings;
  try {
    await (deps.port ?? imapMailbox).probe(credentials);
  } catch (error) {
    return mailboxFailure(error);
  }
  try {
    const now = new Date().toISOString();
    const row = {
      host: settings.host,
      port: settings.port,
      security: settings.security,
      username: settings.username,
      ...sealed,
      authserv_id: authservId,
      uid_validity: null,
      last_uid: null,
      status: "active",
      last_error: null,
      last_polled_at: null,
      ...(scope.userId ? {} : { connected_by: actor.userId }),
      connected_at: now,
      updated_at: now,
    };
    const table = mailboxTable(scope);
    // One mailbox per firm (or per person): replace it if there is one, else connect the first.
    const replaced = await ofMailbox(db.from(table).update(row), scope).select(MAILBOX_COLUMNS);
    if (replaced.error) return internalFailure(replaced.error);
    let data: Record<string, unknown> | null = ((replaced.data ?? []) as unknown as Record<string, unknown>[])[0] ?? null;
    let error: unknown = null;
    if (!data) {
      const created = await db
        .from(table)
        .insert({ org_id: scope.orgId, ...(scope.userId ? { user_id: scope.userId } : {}), ...row })
        .select(MAILBOX_COLUMNS)
        .single();
      data = (created.data as Record<string, unknown> | null) ?? null;
      error = created.error;
    }
    if (error || !data) return internalFailure(error ?? new Error("mailbox_not_saved"));
    // Only after the new mailbox is saved: a replaced mailbox has other UIDs, so what waited for review under the old one cannot be read from the new one.
    const { error: clearError } = await ofScope(db.from("email_intake_messages").delete(), scope).eq("status", "pending");
    if (clearError) return internalFailure(clearError);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: scope.userId ? "email_intake.personal_mailbox_connected" : "email_intake.mailbox_connected",
      surface: "organization",
      detail: { org_id: scope.orgId, host: settings.host, port: settings.port, security: settings.security, authserv_id: authservId, ...(scope.userId ? { user_id: scope.userId } : {}) },
    });
    return ok(toMailbox(data as Record<string, unknown>));
  } catch (error) {
    return internalFailure(error);
  }
}

export async function connectMailbox(
  db: Db,
  actor: Actor & { body: unknown },
  deps: SettingsDeps = {},
): Promise<ServiceResult<EmailIntakeMailbox>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return saveMailbox(db, { orgId: who.data.orgId, userId: null }, actor, deps);
}

/** Deletes a mailbox's credential at once, and what waited for review with it. */
export async function removeMailbox(db: Db, scope: Scope, actor: Actor): Promise<ServiceResult<{ disconnected: true }>> {
  try {
    const { data, error } = await ofMailbox(db.from(mailboxTable(scope)).delete(), scope).select("org_id");
    if (error) return internalFailure(error);
    if (!data || data.length === 0) return failure("not_found", NOT_FOUND, MAILBOX_NOT_CONNECTED_CODE);
    const waiting = ofScope(db.from("email_intake_messages").delete(), scope);
    const { error: clearError } = await (scope.userId ? waiting.in("status", ["pending", "delivering"]) : waiting.eq("status", "pending"));
    if (clearError) return internalFailure(clearError);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: scope.userId ? "email_intake.personal_mailbox_disconnected" : "email_intake.mailbox_disconnected",
      surface: "organization",
      detail: { org_id: scope.orgId, ...(scope.userId ? { user_id: scope.userId } : {}) },
    });
    return ok({ disconnected: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Disconnects the firm's mailbox: the credential is deleted at once, and what waited for review goes with it. */
export async function disconnectMailbox(db: Db, actor: Actor): Promise<ServiceResult<{ disconnected: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return removeMailbox(db, { orgId: who.data.orgId, userId: null }, actor);
}

// ---- Rules ---------------------------------------------------------------------

/** The matters of the firm this person may send email to: private retainers where they are owner or editor. */
export async function listIntakeMatters(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakeMatter[]>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return mattersOf(db, who.data.orgId, actor.userId);
}

export async function mattersOf(db: Db, orgId: string, userId: string): Promise<ServiceResult<EmailIntakeMatter[]>> {
  try {
    const { data: memberships, error } = await db
      .from("matter_memberships")
      .select("matter_id")
      .eq("user_id", userId)
      .eq("status", "active")
      .in("role", ["matter_owner", "editor"])
      .limit(1000);
    if (error) return internalFailure(error);
    const ids = ((memberships ?? []) as { matter_id: string }[]).map((row) => row.matter_id);
    const matters: EmailIntakeMatter[] = [];
    for (let start = 0; start < ids.length; start += 200) {
      const { data, error: matterError } = await db
        .from("matters")
        .select("id, name, project_id, workspace_id")
        .in("id", ids.slice(start, start + 200))
        .eq("is_retainer", true)
        .eq("visibility", "private")
        .eq("status", "open")
        .not("project_id", "is", null);
      if (matterError) return internalFailure(matterError);
      const rows = (data ?? []) as unknown as { id: string; name: string; project_id: string; workspace_id: string }[];
      if (rows.length === 0) continue;
      const { data: spaces, error: spaceError } = await db
        .from("workspaces")
        .select("id")
        .in("id", [...new Set(rows.map((row) => row.workspace_id))])
        .eq("organization_id", orgId);
      if (spaceError) return internalFailure(spaceError);
      const ofFirm = new Set(((spaces ?? []) as { id: string }[]).map((space) => space.id));
      for (const row of rows) if (ofFirm.has(row.workspace_id)) matters.push({ matter_id: row.id, project_id: row.project_id, name: row.name });
    }
    matters.sort((a, b) => a.name.localeCompare(b.name));
    return ok(matters);
  } catch (error) {
    return internalFailure(error);
  }
}

export async function addRule(db: Db, actor: Actor & { body: unknown }): Promise<ServiceResult<EmailIntakeRule>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return createRule(db, { orgId: who.data.orgId, userId: null }, actor);
}

/** A rule of the firm's mailbox, or of one person's own. A rule is never direct when it is made: the owner or admin turns that on. */
export async function createRule(db: Db, scope: Scope, actor: Actor & { body: unknown }): Promise<ServiceResult<EmailIntakeRule>> {
  const body = actor.body as Record<string, unknown> | null;
  const kind = body?.kind;
  if (kind !== "sender" && kind !== "domain") return failure("validation", "kind must be sender or domain.", INVALID_MAILBOX_CODE);
  const pattern = normalizePattern(kind, body?.pattern);
  if (!pattern)
    return failure("validation", kind === "sender" ? "pattern must be an email address." : "pattern must be a domain such as client.com.", INVALID_MAILBOX_CODE);
  const matterId = body?.matter_id;
  const projectId = body?.project_id;
  if (typeof matterId !== "string" || !isUuid(matterId) || typeof projectId !== "string" || !isUuid(projectId))
    return failure("validation", "matter_id and project_id are required.", INVALID_MAILBOX_CODE);
  try {
    // The person who makes the rule must be able to write in the matter now; a rule never reaches a matter they cannot.
    const target = await checkIntakeTarget(db, { matterId, projectId, userId: actor.userId, userEmail: actor.userEmail });
    if (!target.ok || target.data.organizationId !== scope.orgId)
      return failure("unprocessable", "That matter cannot receive email requests.", MATTER_NOT_ELIGIBLE_CODE);
    const { count, error: countError } = await db
      .from("email_intake_rules")
      .select("id", { count: "exact", head: true })
      .eq("org_id", scope.orgId);
    if (countError) return internalFailure(countError);
    if ((count ?? 0) >= MAX_RULES_PER_ORG) return failure("conflict", "The firm has as many rules as it can.", RULE_LIMIT_CODE);
    const { data, error } = await db
      .from("email_intake_rules")
      .insert({ org_id: scope.orgId, mailbox_user_id: scope.userId, kind, pattern, matter_id: matterId, created_by: actor.userId, direct: false })
      .select("id")
      .single();
    if (error && (error as { code?: string }).code === UNIQUE_VIOLATION)
      return failure("conflict", "There is already a rule for that sender.", RULE_EXISTS_CODE);
    if (error || !data) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: "email_intake.rule_added",
      surface: "organization",
      projectId,
      detail: { org_id: scope.orgId, rule_id: (data as { id: string }).id, kind, matter_id: matterId, ...(scope.userId ? { user_id: scope.userId } : {}) },
    });
    const id = (data as { id: string }).id;
    return ok({ id, kind, pattern, project_id: projectId, matter_id: matterId, matter_name: null, direct: false, created_at: new Date().toISOString() });
  } catch (error) {
    return internalFailure(error);
  }
}

export async function deleteRule(db: Db, actor: Actor & { ruleId: unknown }): Promise<ServiceResult<{ deleted: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  return removeRule(db, { orgId: who.data.orgId, userId: null }, actor);
}

export async function removeRule(db: Db, scope: Scope, actor: Actor & { ruleId: unknown }): Promise<ServiceResult<{ deleted: true }>> {
  if (typeof actor.ruleId !== "string" || !isUuid(actor.ruleId)) return failure("not_found", NOT_FOUND);
  try {
    const { data, error } = await ofScope(db.from("email_intake_rules").delete().eq("id", actor.ruleId), scope).select("id, matter_id");
    if (error) return internalFailure(error);
    const row = ((data ?? []) as { id: string; matter_id: string }[])[0];
    if (!row) return failure("not_found", NOT_FOUND);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: "email_intake.rule_removed",
      surface: "organization",
      detail: { org_id: scope.orgId, rule_id: row.id, matter_id: row.matter_id, ...(scope.userId ? { user_id: scope.userId } : {}) },
    });
    return ok({ deleted: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/**
 * The per-rule switch «send directly to Donna» (owner decision E1): set by an
 * owner or admin, off by default. It applies to a rule of the firm's mailbox
 * only, and only for a sender the mailbox's own mail system vouched for.
 */
export async function setRuleDirect(db: Db, actor: Actor & { ruleId: unknown; body: unknown }): Promise<ServiceResult<{ id: string; direct: boolean }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (typeof actor.ruleId !== "string" || !isUuid(actor.ruleId)) return failure("not_found", NOT_FOUND);
  const direct = (actor.body as Record<string, unknown> | null)?.direct;
  if (typeof direct !== "boolean") return failure("validation", "direct must be true or false.", INVALID_MAILBOX_CODE);
  try {
    const { data, error } = await ofScope(db.from("email_intake_rules").update({ direct }).eq("id", actor.ruleId), { orgId: who.data.orgId, userId: null }).select("id, matter_id");
    if (error) return internalFailure(error);
    const row = ((data ?? []) as { id: string; matter_id: string }[])[0];
    if (!row) return failure("not_found", NOT_FOUND);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "email_intake.rule_direct_changed",
      surface: "organization",
      detail: { org_id: who.data.orgId, rule_id: row.id, matter_id: row.matter_id, direct },
    });
    return ok({ id: row.id, direct });
  } catch (error) {
    return internalFailure(error);
  }
}
