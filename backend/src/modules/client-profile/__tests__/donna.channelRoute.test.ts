// Channel work (an email sent directly to Donna, a future group) has no
// person behind it: only the firm's Donna model on the firm's own key runs it.
// No model or no firm key: it fails closed, with no other route.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";
import { resolveDonnaChannelRoute, resolveExtractionRoute } from "../client-profile.extract";
import { keyRow } from "../../playbooks/__tests__/playbookTestKeys";
import { database, ORG as FIRM } from "../../playbooks/__tests__/playbookTestDb";

async function world(options: { donnaModel?: string | null; firmKey?: boolean; ownKey?: boolean; member?: boolean } = {}) {
  const { firmKey = true, ownKey = true, member = true, donnaModel = "claude-sonnet-5-5" } = options;
  const { db, tables } = database([], member ? [{ user_id: "u1", org_id: FIRM, role: "member" }] : []);
  tables.organizations!.forEach((row) => {
    row.allow_personal_ai_keys = true;
    row.model_search_defaults = donnaModel ? { donna_model: donnaModel } : {};
  });
  tables.org_api_keys = firmKey ? [await keyRow({ kind: "org", id: FIRM }, "sk-firm")] : [];
  tables.user_api_keys = ownKey ? [await keyRow({ kind: "user", id: "u1" }, "sk-own")] : [];
  tables.user_profiles = [{ user_id: "u1", last_selected_chat_model: "claude-opus-5" }];
  return db as Db;
}

beforeEach(() => {
  vi.stubEnv("USER_API_KEYS_ENCRYPTION_SECRET", "synthetic-secret");
  for (const name of ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY"]) vi.stubEnv(name, "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the route of Donna's channel work", () => {
  it("runs the firm's Donna model on the firm's key, whatever the acting person chose or owns", async () => {
    const db = await world();
    const routed = await resolveDonnaChannelRoute(db, { userId: "u1", orgId: FIRM });
    expect(routed.ok).toBe(true);
    if (!routed.ok) return;
    expect(routed.data.route).toEqual({ provider: "claude", model: "claude-sonnet-5-5" });
    expect(routed.data.resolved.route.credentialRef.startsWith(`org:${FIRM}:`)).toBe(true);
    expect(routed.data.resolved.apiKeys.claude).toBe("sk-firm");
    // The person's own route is a different one (their model, their key).
    const own = await resolveExtractionRoute(db, { userId: "u1", orgId: FIRM });
    expect(own.ok && own.data.route.model).toBe("claude-opus-5-5");
  });

  it("fails closed when the firm set no Donna model, even if the person has a key", async () => {
    const routed = await resolveDonnaChannelRoute(await world({ donnaModel: null }), { userId: "u1", orgId: FIRM });
    expect(routed).toMatchObject({ ok: false, code: "donna_model_required" });
  });

  it("fails closed when the firm has no key, and never uses the person's own key instead", async () => {
    const routed = await resolveDonnaChannelRoute(await world({ firmKey: false }), { userId: "u1", orgId: FIRM });
    expect(routed).toMatchObject({ ok: false, code: "donna_firm_key_required" });
  });

  it("fails closed for someone who is no longer in the firm", async () => {
    const routed = await resolveDonnaChannelRoute(await world({ member: false }), { userId: "u1", orgId: FIRM });
    expect(routed.ok).toBe(false);
  });
});
