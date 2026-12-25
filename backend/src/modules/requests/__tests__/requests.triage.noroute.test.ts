// A request a direct rule made, with no Donna model or no firm key (docs/email-intake.md):
// Donna does not read it (nothing goes to any model), the card says why, and the
// «run Donna» action runs on the firm's route once it is configured.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";
import type { Db } from "../../../lib/supabase";

vi.mock("../../../lib/training", () => ({ resolveTrainingStage: vi.fn(async () => null), isTrainingMember: vi.fn(async () => false) }));
vi.mock("../../matters/matters.service", () => ({
  authorizeMatterMember: vi.fn(async () => ({
    ok: true,
    data: { organizationId: "org", projectId: "p", matterId: "m", isRetainer: true, canWrite: true },
  })),
}));
vi.mock("../requests.members", () => ({ mayAddMembers: vi.fn(async () => false) }));

import { runTriageNow } from "../requests.triage.act";
import { buildCard } from "../requests.triage.read";
import { executeTriage } from "../requests.triage.run";

const REQUEST = "00000000-0000-4000-8000-000000000a01";
const ACTOR = { userId: "u1", projectId: "p", matterId: "m", requestId: REQUEST };
const missing = (code: string) => async () => ({ ok: false as const, kind: "unprocessable" as const, detail: "x", code });
const route = {
  ok: true as const,
  data: { route: { provider: "claude", model: "firm" }, resolved: { route: { provider: "claude", model: "firm", credentialRef: "org:org:k" }, apiKeys: {} } },
};

function world(fromRule: boolean) {
  return memoryDb({
    projects: [{ id: "p", donna_enabled: true }],
    email_intake_messages: [{ id: "msg-1", org_id: "org", request_id: REQUEST, status: "delivered", delivered_by_rule: fromRule }],
    matter_request_triage_reservations: [],
    matter_request_triage_runs: [],
    request_type_playbooks: [],
    matter_requests: [{ id: REQUEST, matter_id: "m", title: "Contrato", type_id: "t1" }],
  });
}
const card = (db: Db, deps: Parameters<typeof buildCard>[2]) =>
  buildCard(
    db,
    { userId: "u1", userEmail: null, orgId: "org", projectId: "p", matterId: "m", request: { id: REQUEST, type_id: "t1", created_at: new Date().toISOString() }, canWrite: true, mayAddMember: false },
    deps,
  );

beforeEach(() => vi.clearAllMocks());

describe("Donna on a request from a direct rule without the firm's model or key", () => {
  for (const code of ["donna_model_required", "donna_firm_key_required"] as const) {
    const reason = code === "donna_model_required" ? "donna_model_missing" : "donna_key_missing";

    it(`does not run and sends nothing to any model (${reason})`, async () => {
      const db = world(true);
      const askJev = vi.fn();
      const completeText = vi.fn();
      const result = await executeTriage(
        db.db,
        { userId: "u1", orgId: "org", projectId: "p", matterId: "m", requestId: REQUEST, trigger: "manual", channel: true },
        { askJev, completeText, jevKey: "k", resolveChannelRoute: missing(code) as never },
      );
      expect(result).toMatchObject({ ok: false, code: reason });
      expect(askJev).not.toHaveBeenCalled();
      expect(completeText).not.toHaveBeenCalled();
      expect(db.tables.matter_request_triage_runs).toEqual([]);
      expect(db.tables.matter_request_triage_reservations).toEqual([]);
    });

    it(`the card says why, without a run and without «analysing» (${reason})`, async () => {
      const built = await card(world(true).db, { resolveChannelRoute: missing(code) as never });
      expect(built).toMatchObject({ ok: true, data: { not_run_reason: reason, pending: false, run: null } });
    });
  }

  it("the card says nothing once the firm has set the model and key", async () => {
    const built = await card(world(true).db, { resolveChannelRoute: (async () => route) as never });
    // Nothing is being analysed: no run was started for it, so no false «analizando» for minutes.
    expect(built).toMatchObject({ ok: true, data: { not_run_reason: null, pending: false } });
  });

  it("a request from a person (or a lawyer's acceptance) never shows the line, and its route is not asked", async () => {
    const channel = vi.fn(missing("donna_model_required"));
    const built = await card(world(false).db, { resolveChannelRoute: channel as never });
    expect(built).toMatchObject({ ok: true, data: { not_run_reason: null } });
    expect(channel).not.toHaveBeenCalled();
  });

  it("«run Donna» on such a request refuses with the same reason, never a raw error", async () => {
    const result = await runTriageNow(world(true).db, ACTOR, { askJev: vi.fn(), jevKey: "k", resolveChannelRoute: missing("donna_firm_key_required") as never });
    expect(result).toMatchObject({ ok: false, kind: "conflict", code: "donna_key_missing" });
  });

  it("«run Donna» on a request from a rule takes the firm's Donna route, not the person's", async () => {
    const person = vi.fn();
    const channel = vi.fn(async () => route);
    // The run goes on to read the request; stop it at the first thing it needs after the route.
    await runTriageNow(world(true).db, ACTOR, { resolveRoute: person as never, resolveChannelRoute: channel as never, jevKey: null }).catch(() => undefined);
    expect(channel).toHaveBeenCalled();
    expect(person).not.toHaveBeenCalled();
  });

  it("«run Donna» on any other request keeps the person's route and never asks the firm's", async () => {
    const person = vi.fn(async () => route);
    const channel = vi.fn(missing("donna_model_required"));
    await runTriageNow(world(false).db, ACTOR, { resolveRoute: person as never, resolveChannelRoute: channel as never, jevKey: null }).catch(() => undefined);
    expect(channel).not.toHaveBeenCalled();
  });
});
