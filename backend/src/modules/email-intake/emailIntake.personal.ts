/**
 * Personal mailboxes (owner decision E3, docs/email-intake.md). An owner or
 * admin authorizes specific members (never a pupil) to connect their own
 * mailbox, with rules they make themselves for matters where they are owner or
 * editor. From it LiTT records only the messages whose verified sender matches
 * one of that person's rules; every other message is never recorded or read.
 * Revoking the authorization disconnects the mailbox and deletes the credential.
 */

import type { EmailIntakeAuthorizations, EmailIntakeInbox, EmailIntakeMailbox, EmailIntakePersonal, EmailIntakeRule } from "@mike/contracts";
import { recordAudit } from "../../lib/audit";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { getOrgRole } from "../../lib/access";
import { isPupil, orgManager, personalScope, type Actor } from "./emailIntake.access";
import { acceptMessage, dropMessage, readInbox } from "./emailIntake.inbox";
import { ofMailbox, ofScope, type Scope } from "./emailIntake.scope";
import { createRule, loadRules, mattersOf, removeMailbox, removeRule, saveMailbox, toMailbox, type SettingsDeps } from "./emailIntake.settings";
import { PUPIL_NOT_ALLOWED_CODE } from "./emailIntake.shared";

const NOT_FOUND = "Not found";
const MAILBOX_COLUMNS = "host, port, security, username, authserv_id, status, last_error, last_polled_at, connected_at";

// ---- Authorizations (owner or admin) ------------------------------------------------

export async function listAuthorizations(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakeAuthorizations>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  const { data, error } = await db.from("email_intake_authorizations").select("user_id").eq("org_id", who.data.orgId).limit(1000);
  if (error) return internalFailure(error);
  return ok({ user_ids: ((data ?? []) as { user_id: string }[]).map((row) => row.user_id) });
}

/** Allows a member of the firm to connect a personal mailbox. A pupil cannot be authorized. */
export async function authorizeMember(db: Db, actor: Actor & { targetUserId: unknown }): Promise<ServiceResult<{ authorized: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (typeof actor.targetUserId !== "string" || !isUuid(actor.targetUserId)) return failure("not_found", NOT_FOUND);
  try {
    const role = await getOrgRole(actor.targetUserId, who.data.orgId, db);
    if (!role) return failure("not_found", NOT_FOUND);
    if (await isPupil(db, who.data.orgId, actor.targetUserId))
      return failure("unprocessable", "A pupil cannot connect a personal mailbox.", PUPIL_NOT_ALLOWED_CODE);
    const { data: existing, error: existsError } = await db
      .from("email_intake_authorizations")
      .select("user_id")
      .eq("org_id", who.data.orgId)
      .eq("user_id", actor.targetUserId)
      .limit(1);
    if (existsError) return internalFailure(existsError);
    if ((existing ?? []).length > 0) return ok({ authorized: true });
    const { error } = await db
      .from("email_intake_authorizations")
      .insert({ org_id: who.data.orgId, user_id: actor.targetUserId, authorized_by: actor.userId });
    if (error) return internalFailure(error);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: who.data.orgId,
      action: "email_intake.personal_authorized",
      surface: "organization",
      detail: { org_id: who.data.orgId, user_id: actor.targetUserId },
    });
    return ok({ authorized: true });
  } catch (error) {
    return internalFailure(error);
  }
}

/** Revokes the authorization: the personal mailbox is disconnected, its credential and what waited are deleted. */
export async function revokeMember(db: Db, actor: Actor & { targetUserId: unknown }): Promise<ServiceResult<{ revoked: true }>> {
  const who = await orgManager(db, actor);
  if (!who.ok) return who;
  if (typeof actor.targetUserId !== "string" || !isUuid(actor.targetUserId)) return failure("not_found", NOT_FOUND);
  const scope: Scope = { orgId: who.data.orgId, userId: actor.targetUserId };
  try {
    const { data, error } = await db
      .from("email_intake_authorizations")
      .delete()
      .eq("org_id", scope.orgId)
      .eq("user_id", actor.targetUserId)
      .select("user_id");
    if (error) return internalFailure(error);
    if (!data || data.length === 0) return failure("not_found", NOT_FOUND);
    const { error: mailboxError } = await ofMailbox(db.from("email_intake_personal_mailboxes").delete(), scope);
    if (mailboxError) return internalFailure(mailboxError);
    const { error: rulesError } = await ofScope(db.from("email_intake_rules").delete(), scope);
    if (rulesError) return internalFailure(rulesError);
    const { error: waitingError } = await ofScope(db.from("email_intake_messages").delete(), scope).in("status", ["pending", "delivering"]);
    if (waitingError) return internalFailure(waitingError);
    await recordAudit(db, {
      userId: actor.userId,
      userEmail: actor.userEmail ?? null,
      orgId: scope.orgId,
      action: "email_intake.personal_revoked",
      surface: "organization",
      detail: { org_id: scope.orgId, user_id: actor.targetUserId },
    });
    return ok({ revoked: true });
  } catch (error) {
    return internalFailure(error);
  }
}

// ---- The member's own mailbox -------------------------------------------------------

export async function getPersonalSettings(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakePersonal>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  const scope: Scope = who.data;
  const { data, error } = await ofMailbox(db.from("email_intake_personal_mailboxes").select(MAILBOX_COLUMNS), scope).maybeSingle();
  if (error) return internalFailure(error);
  const matters = await mattersOf(db, scope.orgId, scope.userId!);
  if (!matters.ok) return matters;
  const rules = await loadRules(db, scope, new Map(matters.data.map((matter) => [matter.matter_id, matter])));
  if (!rules.ok) return rules;
  const mailbox: EmailIntakeMailbox | null = data ? toMailbox(data as Record<string, unknown>) : null;
  return ok({ mailbox, rules: rules.data as EmailIntakeRule[], matters: matters.data });
}

export async function connectPersonalMailbox(db: Db, actor: Actor & { body: unknown }, deps: SettingsDeps = {}): Promise<ServiceResult<EmailIntakeMailbox>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return saveMailbox(db, who.data, actor, deps);
}

export async function disconnectPersonalMailbox(db: Db, actor: Actor): Promise<ServiceResult<{ disconnected: true }>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return removeMailbox(db, who.data, actor);
}

export async function addPersonalRule(db: Db, actor: Actor & { body: unknown }): Promise<ServiceResult<EmailIntakeRule>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return createRule(db, who.data, actor);
}

export async function deletePersonalRule(db: Db, actor: Actor & { ruleId: unknown }): Promise<ServiceResult<{ deleted: true }>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return removeRule(db, who.data, actor);
}

export async function listPersonalInbox(db: Db, actor: Actor): Promise<ServiceResult<EmailIntakeInbox>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return readInbox(db, who.data, actor.userId);
}

export async function assignPersonalMessage(db: Db, actor: Actor & { messageId: unknown; body: unknown }): Promise<ServiceResult<{ queued: true }>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return acceptMessage(db, who.data, actor);
}

export async function discardPersonalMessage(db: Db, actor: Actor & { messageId: unknown }): Promise<ServiceResult<{ discarded: true }>> {
  const who = await personalScope(db, actor);
  if (!who.ok) return who;
  return dropMessage(db, who.data, actor);
}
