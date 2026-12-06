// A run on a request that email delivered with no person behind it (a direct
// rule) takes the firm's Donna route; a run a person asks for keeps theirs.
import { describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import { resolveTriageRoute } from "../requests.triage.run";

const route = (label: string) => ({
  ok: true as const,
  data: { route: { provider: "claude", model: label }, resolved: { route: { provider: "claude", model: label, credentialRef: label }, apiKeys: {} } },
});
const db = {} as Db;
const ctx = { userId: "creator", orgId: "org", projectId: "p", matterId: "m", requestId: "r" };

describe("the route of a triage run", () => {
  it("uses the firm's Donna route for channel work and never asks for the person's route", async () => {
    const person = vi.fn(async () => route("person") as never);
    const channel = vi.fn(async () => route("firm") as never);
    const routed = await resolveTriageRoute(db, { ...ctx, trigger: "auto", channel: true }, { resolveRoute: person, resolveChannelRoute: channel });
    expect(routed.ok && routed.data.route.model).toBe("firm");
    expect(channel).toHaveBeenCalledWith(db, { userId: "creator", orgId: "org" });
    expect(person).not.toHaveBeenCalled();
  });

  it("keeps the person's route for work a person starts", async () => {
    const person = vi.fn(async () => route("person") as never);
    const channel = vi.fn(async () => route("firm") as never);
    const routed = await resolveTriageRoute(db, { ...ctx, trigger: "manual" }, { resolveRoute: person, resolveChannelRoute: channel });
    expect(routed.ok && routed.data.route.model).toBe("person");
    expect(channel).not.toHaveBeenCalled();
  });

  it("does not fall back to the person's route when the firm's route fails", async () => {
    const person = vi.fn(async () => route("person") as never);
    const channel = vi.fn(async () => ({ ok: false, kind: "unprocessable", detail: "x", code: "donna_firm_key_required" }) as never);
    const routed = await resolveTriageRoute(db, { ...ctx, trigger: "auto", channel: true }, { resolveRoute: person, resolveChannelRoute: channel });
    expect(routed.ok).toBe(false);
    expect(person).not.toHaveBeenCalled();
  });
});
