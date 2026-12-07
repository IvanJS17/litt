// The class rule (docs/email-intake.md): Donna's work on a request a direct rule made runs ONLY on
// the firm's Donna model. Whether a request is channel work is read from the request itself in
// ONE place (runTriage), so no trigger (creation, a linked document, the retry, «Analizar ahora»)
// can forget a flag and spend the person's route or the platform's Jev.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "../../../__tests__/helpers/memoryDb";

const h = vi.hoisted(() => ({ jev: vi.fn(), llm: vi.fn(), person: vi.fn(), channel: vi.fn() }));
vi.mock("../../../lib/jev", async (orig) => ({ ...(await orig<typeof import("../../../lib/jev")>()), askJev: h.jev, jevApiKey: () => "k" }));
vi.mock("../../../lib/llm", async (orig) => ({ ...(await orig<typeof import("../../../lib/llm")>()), completeText: h.llm }));
vi.mock("../../client-profile/client-profile.service", async (orig) => ({
  ...(await orig<typeof import("../../client-profile/client-profile.service")>()),
  resolveDonnaChannelRoute: h.channel,
  resolveExtractionRoute: h.person,
}));

import { flushDocumentTriage, scheduleAutoTriage, scheduleDocumentTriage, settleTriageRuns } from "../requests.triage.run";

const REQUEST = "00000000-0000-4000-8000-000000000b01";
const ctx = { userId: "u1", orgId: "org", projectId: "p", matterId: "m", requestId: REQUEST };
const world = (fromRule: boolean) =>
  memoryDb({
    projects: [{ id: "p", donna_enabled: true }],
    email_intake_messages: [{ id: "msg", org_id: "org", request_id: REQUEST, delivered_by_rule: fromRule }],
    matter_request_triage_reservations: [],
    matter_request_triage_runs: [],
    matter_requests: [{ id: REQUEST, matter_id: "m", title: "Contrato", type_id: "t1" }],
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.channel.mockResolvedValue({ ok: false, kind: "unprocessable", detail: "x", code: "donna_model_required" });
});

describe("a request a direct rule made, with no Donna model, whichever trigger fires", () => {
  const nothingRan = (db: ReturnType<typeof world>) => {
    expect(h.jev).not.toHaveBeenCalled();
    expect(h.llm).not.toHaveBeenCalled();
    expect(h.person).not.toHaveBeenCalled();
    expect(db.tables.matter_request_triage_runs).toEqual([]);
    expect(db.tables.matter_request_triage_reservations).toEqual([]);
  };

  it("a document linked to it (scheduleDocumentTriage, no flag passed) runs nothing", async () => {
    const db = world(true);
    scheduleDocumentTriage(db.db, ctx);
    flushDocumentTriage();
    await settleTriageRuns();
    expect(h.channel).toHaveBeenCalled();
    nothingRan(db);
  });

  it("the automatic run on creation (scheduleAutoTriage, no flag passed) runs nothing", async () => {
    const db = world(true);
    scheduleAutoTriage(db.db, ctx);
    await settleTriageRuns();
    expect(h.channel).toHaveBeenCalled();
    nothingRan(db);
  });

  it("a request that did not come from a rule keeps the person's route and never asks the firm's", async () => {
    const db = world(false);
    scheduleAutoTriage(db.db, ctx);
    await settleTriageRuns();
    expect(h.channel).not.toHaveBeenCalled();
  });
});

describe("every triage entry point goes through the one resolver", () => {
  const dir = join(__dirname, "..");
  const sources = readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => [name, readFileSync(join(dir, name), "utf8")] as const);

  it("no caller passes its own channel flag: it is read from the request", () => {
    for (const [name, text] of sources) {
      if (name === "requests.triage.run.ts" || name === "requests.triage.channel.ts") continue;
      const calls = text.match(/(scheduleAutoTriage|scheduleDocumentTriage|executeTriage)\(/g);
      if (calls) expect(text, `${name} passes a channel flag`).not.toMatch(/channel:\s*(true|target\.channel|channel)/);
    }
    const intake = readFileSync(join(__dirname, "../../email-intake/emailIntake.deliver.ts"), "utf8");
    expect(intake).not.toMatch(/channel:\s*true/);
  });

  it("runTriage, the one function every trigger ends in, reads the origin of the request", () => {
    const run = sources.find(([name]) => name === "requests.triage.run.ts")![1];
    const body = run.slice(run.indexOf("async function runTriage("), run.indexOf("export function scheduleAutoTriage"));
    expect(body).toMatch(/isDirectRuleRequest\(/);
    // Every start of a run is runTriage: the others only call it.
    const starts = [...run.matchAll(/await runTriage\(|= runTriage\(/g)].length;
    expect(starts).toBeGreaterThanOrEqual(3);
    // ... and it does so before anything is reserved or sent.
    expect(body.indexOf("isDirectRuleRequest(")).toBeLessThan(body.indexOf("reserveRun("));
    expect(body.indexOf("isDirectRuleRequest(")).toBeLessThan(body.indexOf("askJev"));
  });
});
