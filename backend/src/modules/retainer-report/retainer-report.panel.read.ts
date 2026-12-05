/**
 * Reads what the partner's panel needs from the modules that own it (requests,
 * client profile, radar) and hands it to the pure builder. Same access as the
 * report: an owner or editor of a private retainer matter who is not in
 * training; anyone else gets what the report gives them (404 for a person who
 * is not on the matter, an administrator without membership included). The
 * panel is computed on every read; it is never stored or exported.
 */

import type { RetainerPanel } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { loadFacts } from "../client-profile/client-profile.service";
import { getMatterRadar } from "../radar/radar.service";
import { listMatterRequests } from "../requests/requests.service";
import { readRetainerCap } from "./retainer-report.cap";
import { buildPanel } from "./retainer-report.panel";
import { authorizeReportWriter, type ReportActor } from "./retainer-report.read";
import { INVALID_REPORT_CODE, parsePanelQuarter, todayInMexicoCity } from "./retainer-report.shared";

const isConfirmed = (fact: { status: string; stale_reason: unknown }) => fact.status === "confirmed" && fact.stale_reason === null;

export async function getRetainerPanel(db: Db, actor: ReportActor & { quarter: unknown }): Promise<ServiceResult<RetainerPanel>> {
  try {
    const access = await authorizeReportWriter(db, actor);
    if (!access.ok) return access;
    const now = actor.now ?? new Date();
    const today = todayInMexicoCity(now);
    const select = parsePanelQuarter(actor.quarter, today);
    if (!select) return failure("validation", "quarter must be current or a past quarter such as 2026-Q3.", INVALID_REPORT_CODE);

    const { data: matter, error } = await db.from("matters").select("name").eq("id", access.data.matterId).maybeSingle();
    if (error) return internalFailure(error);
    const requests = await listMatterRequests(db, actor);
    if (!requests.ok) return requests;
    const facts = await loadFacts(db, access.data);
    if (!facts.ok) return facts;
    const radar = await getMatterRadar(db, { ...actor, now });
    if (!radar.ok) return radar;

    const cap = await readRetainerCap(db, access.data.matterId);

    const horizonEnd = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
    const upcoming = radar.data.items.filter(
      (item) =>
        item.due_on !== null &&
        (item.state === "open" || item.state === "acknowledged") &&
        item.due_on >= today &&
        item.due_on <= horizonEnd,
    ).length;
    return ok(
      buildPanel({
        today,
        select,
        matterName: (matter as { name?: string | null } | null)?.name ?? null,
        requests: requests.data.requests,
        types: requests.data.types,
        confirmedFacts: facts.data.filter(isConfirmed).length,
        upcoming,
        cap,
        canSetCap: access.data.role === "matter_owner",
      }),
    );
  } catch (error) {
    return internalFailure(error);
  }
}
