/**
 * Reads the triage card of a request: the latest run, what it proposed, and
 * what the lawyer decided about each item. Everyone who can read the request
 * reads the card; only an owner or editor who is not in training decides.
 */

import type { MatterRequestComplexity, SuggestedOwner, TriageCard, TriageDecision, TriageItem, TriageRun, TriageUrgency } from "@mike/contracts";
import { keepReadableDerived, type DerivedReader } from "../../lib/access";
import { isTrainingMember } from "../../lib/training";
import { loadCreatorProfiles } from "../../lib/userLookup";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { isUuid } from "../../lib/uuid";
import { authorizeMatterMember } from "../matters/matters.service";
import { mayAddMembers } from "./requests.members";
import { ACCESS_COLUMNS, type AccessRow, openableBy } from "./requests.playbookAccess";
import { channelGap, type DonnaNotRunReason } from "./requests.triage.channel";
import { isDirectRuleRequest } from "./requests.triage.origin";
import { donnaEnabled, isTriagePending, playbooksForType, type TriageDeps } from "./requests.triage.run";
import { trashedAmong } from "../../lib/trashedDocuments";
import { suggestOwner } from "./requests.triage.suggest";
import { countMonthRuns } from "./requests.triage.usage";
import { DONNA_MONTHLY_RUN_CAP, DRAFT_KINDS } from "./requests.triage.shared";

type Actor = { userId: string; userEmail?: string | null; projectId: unknown; matterId: unknown; requestId: unknown };

const NOT_FOUND = "Not found";

/**
 * People in training see the card and cannot decide on it, as with rule
 * suggestions (radar.trainee.ts): "in training" is the training module's one
 * definition (isTrainingMember).
 */
export async function isTraineeIn(db: Db, userId: string, orgId: string, projectId: string): Promise<boolean> {
  return await isTrainingMember(db, userId, orgId);
}
/** A request created this recently, with the switch on and no run yet, is still being analysed. */
const FRESH_MS = 3 * 60_000;

type RunRow = {
  id: string;
  trigger: "auto" | "manual";
  created_at: string;
  classify_status: TriageRun["classify_status"];
  generative_status: TriageRun["generative_status"];
  docs_total: number;
  docs_read: number;
  docs_partial: number;
  read_version_ids: string[] | null;
  unread_version_ids: string[] | null;
  quotes_rejected: number;
};
type ItemRow = {
  id: string;
  kind: TriageItem["kind"];
  position: number;
  value_type_id: string | null;
  value_enum: string | null;
  value_user_id: string | null;
  confidence: number | string | null;
  low_confidence: boolean;
  forced_by_alarm: boolean;
  draft_text: string | null;
  draft_purpose: string | null;
  playbook_id: string | null;
  version_id: string | null;
};
type DecisionRow = TriageDecision & { item_id: string };

const RUN_COLUMNS =
  "id, trigger, created_at, classify_status, generative_status, docs_total, docs_read, docs_partial, read_version_ids, unread_version_ids, quotes_rejected";
const ITEM_COLUMNS =
  "id, kind, position, value_type_id, value_enum, value_user_id, confidence, low_confidence, forced_by_alarm, draft_text, draft_purpose, playbook_id, version_id";
const DECISION_COLUMNS =
  "item_id, action, actor_user_id, created_at, edited_type_id, edited_enum, edited_user_id, edited_text, edited_purpose";

const KIND_ORDER: Record<string, number> = { type: 0, complexity: 1, urgency: 2, candidate: 3, strategy: 4, question: 5, document: 6 };

export async function latestRun(db: Db, requestId: string): Promise<ServiceResult<RunRow | null>> {
  const { data, error } = await db
    .from("matter_request_triage_runs")
    .select(RUN_COLUMNS)
    .eq("request_id", requestId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) return internalFailure(error);
  return ok(((data ?? []) as unknown as RunRow[])[0] ?? null);
}

/**
 * Donna's drafts are computed from the versions her run read (AGENTS.md, rule 2): they are served only to
 * who can open every one of those documents now. A version that is gone counts as one that cannot be opened.
 */
export async function draftsReadable(db: Db, reader: DerivedReader, run: Pick<RunRow, "read_version_ids">): Promise<ServiceResult<boolean>> {
  const ids = [...new Set(run.read_version_ids ?? [])];
  if (ids.length === 0) return ok(true);
  const { data, error } = await db.from("document_versions").select("id, document_id").in("id", ids).is("deleted_at", null);
  if (error) return internalFailure(error);
  const found = (data ?? []) as unknown as { document_id: string }[];
  const sources = found.length === ids.length ? found.map((version) => version.document_id) : null;
  return ok((await keepReadableDerived(db, reader, [sources], (one) => one)).length === 1);
}

/** Builds the card for a request the caller can already read. */
export async function buildCard(
  db: Db,
  input: {
    userId: string;
    userEmail: string | null | undefined;
    orgId: string;
    projectId: string;
    matterId: string;
    request: { id: string; type_id: string; created_at: string; complexity?: MatterRequestComplexity };
    canWrite: boolean;
    /** The reader may add a person to the matter (its owner or a firm admin who can open it). */
    mayAddMember: boolean;
  },
  deps: TriageDeps = {},
): Promise<ServiceResult<TriageCard>> {
  const [enabled, used, runResult, trainee] = await Promise.all([
    donnaEnabled(db, input.projectId),
    countMonthRuns(db, input.orgId),
    latestRun(db, input.request.id),
    isTraineeIn(db, input.userId, input.orgId, input.projectId),
  ]);
  if (!enabled.ok) return enabled;
  if (!used.ok) return used;
  if (!runResult.ok) return runResult;
  const run = runResult.data;
  const usage = { used: used.data, limit: DONNA_MONTHLY_RUN_CAP };
  const canDecide = input.canWrite && !trainee;
  const fresh = Date.now() - new Date(input.request.created_at).getTime() < FRESH_MS;
  // A request a direct rule made, that Donna has not read, when the firm's model or key is missing now:
  // one plain line, and nothing is "being analysed".
  let notRunReason: DonnaNotRunReason | null = null;
  let fromRuleNoRun = false;
  if (run === null && enabled.data) {
    const fromRule = await isDirectRuleRequest(db, input.request.id);
    if (!fromRule.ok) return fromRule;
    fromRuleNoRun = fromRule.data;
    if (fromRule.data) {
      const gap = await channelGap(db, { userId: input.userId, orgId: input.orgId }, deps);
      if (!gap.ok) return gap;
      notRunReason = gap.data;
    }
  }
  const pending =
    isTriagePending(input.request.id) ||
    (run === null && enabled.data && used.data < DONNA_MONTHLY_RUN_CAP && fresh && !fromRuleNoRun);
  if (!run) {
    const playbooks = await playbooksForType(db, input.orgId, input.request.type_id, input.userId);
    if (!playbooks.ok) return playbooks;
    return ok({ enabled: enabled.data, can_decide: canDecide, pending, usage, run: null, items: [], drafts_withheld: false, playbooks: playbooks.data, suggested_owner: null, not_run_reason: notRunReason });
  }

  const readable = await draftsReadable(db, { userId: input.userId, userEmail: input.userEmail }, run);
  if (!readable.ok) return readable;
  const withheld = !readable.data;

  const [itemsRead, unread] = await Promise.all([
    db.from("matter_request_triage_items").select(ITEM_COLUMNS).eq("run_id", run.id).limit(200),
    (run.unread_version_ids ?? []).length > 0
      ? db.from("document_versions").select("id, filename, document_id").in("id", run.unread_version_ids ?? [])
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (itemsRead.error) return internalFailure(itemsRead.error);
  if (unread.error) return internalFailure(unread.error);
  const rows = ((itemsRead.data ?? []) as unknown as ItemRow[]).sort(
    (a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.position - b.position,
  );
  const decisionsRead = rows.length
    ? await db
        .from("matter_request_triage_decisions")
        .select(DECISION_COLUMNS)
        .eq("request_id", input.request.id)
        .in("item_id", rows.map((row) => row.id))
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(1000)
    : { data: [], error: null };
  if (decisionsRead.error) return internalFailure(decisionsRead.error);
  // The latest decision of an item is its state.
  const decisions = new Map<string, TriageDecision>();
  for (const { item_id, ...decision } of (decisionsRead.data ?? []) as unknown as DecisionRow[])
    decisions.set(item_id, decision);

  const playbookIds = [...new Set(rows.map((row) => row.playbook_id).filter((id): id is string => !!id))];
  const named = new Map<string, string>();
  if (playbookIds.length > 0) {
    const { data, error } = await db.from("playbooks").select(ACCESS_COLUMNS).eq("org_id", input.orgId).in("id", playbookIds);
    if (error) return internalFailure(error);
    try {
      for (const row of await openableBy(db, input.userId, input.orgId, (data ?? []) as unknown as AccessRow[])) named.set(row.id, row.name);
    } catch (caught) {
      return internalFailure(caught);
    }
  }
  const candidateIds = rows.filter((row) => row.value_user_id).map((row) => ({ user_id: row.value_user_id as string }));
  const profiles = candidateIds.length > 0 ? await loadCreatorProfiles(db, candidateIds) : new Map();

  const items: TriageItem[] = rows.map((row) => {
    const profile = row.value_user_id ? profiles.get(row.value_user_id) : undefined;
    const hide = withheld && DRAFT_KINDS.includes(row.kind);
    const decision = decisions.get(row.id) ?? null;
    return {
      id: row.id,
      kind: row.kind,
      position: row.position,
      type_id: row.value_type_id,
      enum_value: row.value_enum,
      user_id: row.value_user_id,
      user_label: profile?.display_name ?? profile?.email ?? null,
      text: hide ? null : row.draft_text,
      purpose: hide ? null : row.draft_purpose,
      playbook: row.playbook_id && named.has(row.playbook_id) ? { id: row.playbook_id, name: named.get(row.playbook_id) as string } : null,
      confidence: row.confidence === null ? null : Number(row.confidence),
      low_confidence: row.low_confidence,
      forced_by_alarm: row.forced_by_alarm,
      cited: row.version_id !== null,
      decision: hide && decision ? { ...decision, edited_text: null, edited_purpose: null } : decision,
    };
  });

  const suggestedType = items.find((item) => item.kind === "type")?.type_id ?? input.request.type_id;
  const playbooks = await playbooksForType(db, input.orgId, suggestedType, input.userId);
  if (!playbooks.ok) return playbooks;
  // Who could take it: only for somebody who decides on the card, made in code from
  // the matter's own team. When it cannot be made the card is the same without it.
  let suggestedOwner: SuggestedOwner | null = null;
  if (canDecide) {
    const effective = (item: TriageItem | undefined): string | null =>
      item?.decision?.action === "edited" ? (item.decision.edited_enum ?? null) : (item?.enum_value ?? null);
    // A proposal the lawyer discarded no longer counts: the request keeps its own complexity.
    const complexityItem = items.find((item) => item.kind === "complexity");
    const complexity = complexityItem?.decision?.action === "discarded" ? input.request.complexity : (effective(complexityItem) ?? input.request.complexity);
    const urgency = effective(items.find((item) => item.kind === "urgency"));
    const suggested = await suggestOwner(db, {
      userId: input.userId,
      orgId: input.orgId,
      projectId: input.projectId,
      matterId: input.matterId,
      requestId: input.request.id,
      typeId: input.request.type_id,
      complexity: (complexity ?? "standard") as MatterRequestComplexity,
      urgency: urgency as TriageUrgency | null,
      jevUserId: items.find((item) => item.kind === "candidate")?.user_id ?? null,
      canAddMember: input.mayAddMember,
    });
    if (suggested.ok) suggestedOwner = suggested.data;
  }
  // A run may have left a document unread before it was removed from the matter: its name is not
  // shown while it is in the Papelera (the entry goes with it, as the run no longer counts it).
  const unreadRows = (unread.data ?? []) as unknown as { id: string; filename: string | null; document_id: string }[];
  const trashed = await trashedAmong(db, unreadRows.map((row) => row.document_id));
  if (!trashed.ok) return trashed;
  const hidden = new Set(unreadRows.filter((row) => trashed.data.has(row.document_id)).map((row) => row.id));
  const names = new Map(unreadRows.filter((row) => !hidden.has(row.id)).map((row) => [row.id, row.filename]));
  return ok({
    enabled: enabled.data,
    can_decide: canDecide,
    pending,
    usage,
    run: {
      id: run.id,
      trigger: run.trigger,
      created_at: run.created_at,
      classify_status: run.classify_status,
      generative_status: run.generative_status,
      docs_total: run.docs_total,
      docs_read: run.docs_read,
      docs_partial: run.docs_partial,
      read_version_ids: run.read_version_ids ?? [],
      unread: (run.unread_version_ids ?? []).filter((id) => !hidden.has(id)).map((id) => ({ version_id: id, filename: names.get(id) ?? null })),
      quotes_rejected: run.quotes_rejected,
    },
    items,
    drafts_withheld: withheld,
    playbooks: playbooks.data,
    suggested_owner: suggestedOwner,
    not_run_reason: null,
  });
}

/** `GET …/requests/:requestId/triage`. */
export async function getTriageCard(db: Db, actor: Actor): Promise<ServiceResult<TriageCard>> {
  try {
    const access = await authorizeMatterMember(db, actor);
    if (!access.ok) return access;
    if (!access.data.isRetainer) return failure("not_found", NOT_FOUND);
    if (typeof actor.requestId !== "string" || !isUuid(actor.requestId)) return failure("not_found", NOT_FOUND);
    const { data, error } = await db
      .from("matter_requests")
      .select("id, type_id, created_at, complexity")
      .eq("id", actor.requestId)
      .eq("matter_id", access.data.matterId)
      .maybeSingle();
    if (error) return internalFailure(error);
    if (!data) return failure("not_found", NOT_FOUND);
    return await buildCard(db, {
      userId: actor.userId,
      userEmail: actor.userEmail,
      orgId: access.data.organizationId,
      projectId: access.data.projectId,
      matterId: access.data.matterId,
      request: data as unknown as { id: string; type_id: string; created_at: string; complexity: MatterRequestComplexity },
      canWrite: access.data.canWrite,
      mayAddMember: access.data.canWrite && (await mayAddMembers(db, actor.userId, access.data)),
    });
  } catch (error) {
    return internalFailure(error);
  }
}
