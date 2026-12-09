import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// «Cambios de ley» only informs the lawyer. Accepting or dismissing an alert
// creates no request and nothing in this module sends email, WhatsApp, a push
// or anything to a client. A text scan of the module's production sources.

const dir = resolve(__dirname, "..");
const sources = readdirSync(dir)
  .filter((name) => name.endsWith(".ts"))
  .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1") }));

describe("law alerts send nothing outward", () => {
  it("reads the module's files", () => {
    expect(sources.map((s) => s.name)).toEqual(expect.arrayContaining(["lawAlerts.sweep.ts", "lawAlerts.decide.ts", "lawAlerts.settings.ts"]));
  });

  it("imports no mail, WhatsApp, portal, notification or request module", () => {
    const outbound = /from\s+["'][^"']*(email|mail|whatsapp|portal|notif|push|sms|twilio|requests|webhook|channels?)[^"']*["']/i;
    for (const { name, text } of sources) expect(text.match(outbound)?.[0] ?? null, name).toBeNull();
  });

  it("calls no sender and no network call of its own (its one outside call is Jev's client and ContextLex MX's connection)", () => {
    for (const { name, text } of sources) {
      expect(text, name).not.toMatch(/\b(sendMail|sendEmail|sendMessage|sendWhatsapp|sendWhatsApp|notify\w*|enqueueEmail|createRequest|createMatterRequest)\s*\(/);
      expect(text, name).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it("writes only its own tables and the audit/usage records", () => {
    const written = new Set<string>();
    for (const { text } of sources)
      for (const match of text.matchAll(/\.from\(\s*"(\w+)"\s*\)\s*\.(?:insert|upsert|update|delete)\(/g)) written.add(match[1]);
    // Multi-line chains: also `.from("x")` followed by a write on a later line.
    for (const { text } of sources)
      for (const match of text.matchAll(/\.from\(\s*"(\w+)"\s*\)\s*(?:\.\w+\([^)]*\)\s*)*?\.(?:insert|upsert|update|delete)\(/g)) written.add(match[1]);
    for (const own of ["law_alerts", "law_alert_notices", "law_alert_sweeps", "matter_law_alert_settings"]) expect(written.has(own), own).toBe(true);
    for (const table of written) expect(["audit_events", "law_alert_notices", "law_alert_runs", "law_alert_sweeps", "law_alerts", "matter_law_alert_settings", "ai_call_usage"]).toContain(table);
  });
});
