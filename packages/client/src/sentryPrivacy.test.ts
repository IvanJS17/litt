import { describe, expect, it } from "vitest";
import { diagnosticEnvelope, diagnosticEvent } from "./sentryPrivacy";

// The backend runs the full battery on the same file (sentryPrivacy.test.ts
// there; sentryMirror.test.ts keeps the two copies equal). This is the
// browser-side proof that the copy the web app and the Word add-in ship
// rebuilds an event from the allowlist.
describe("the client copy of the privacy boundary", () => {
  const event = {
    event_id: "0123456789abcdef0123456789abcdef",
    level: "error",
    platform: "javascript",
    message: "Failed to open Contrato de arrendamiento de Acme SA",
    user: { id: "u1", email: "jane.doe@acme.example" },
    request: { url: "https://litt.example.test/projects/8f1c?token=s3cr3t", headers: { cookie: "session=abc" }, data: "cláusula quinta" },
    tags: { operation: "document.open", component: "viewer", document_name: "Contrato de arrendamiento", http_route: "/projects/8f1c/documents/Contrato" },
    extra: { note: "cláusula quinta" },
    breadcrumbs: [{ category: "ui.click", message: "button.save Acme" }, { category: "litt.stage", message: "load-doc" }],
    exception: {
      values: [
        {
          type: "TypeError",
          value: "Cannot read Acme SA",
          stacktrace: {
            frames: [
              { filename: "https://litt.example.test/_next/static/chunks/app-1a2b3c.js", lineno: 1, colno: 88, function: "t", vars: { a: "Acme" } },
              { filename: "https://cdn.other.example.test/Contrato.js", lineno: 2 },
            ],
          },
        },
      ],
    },
  };

  it("sends labels, ids, code locations and the stage trail, and nothing of the page or the person", () => {
    const out = diagnosticEvent(event);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/Acme|Contrato|jane|token|cookie|cláusula|s3cr3t/);
    expect(out.tags).toEqual({ operation: "document.open", component: "viewer", http_route: "/projects/:id/documents/:id" });
    expect(out.breadcrumbs).toEqual([{ category: "litt.stage", message: "load-doc" }]);
    expect(out).not.toHaveProperty("user");
    expect(out).not.toHaveProperty("request");
    expect(out).not.toHaveProperty("extra");
    const [exception] = (out.exception as { values: Array<{ stacktrace: { frames: unknown[] } }> }).values;
    expect(exception.stacktrace.frames).toEqual([{ filename: "_next/static/chunks/app-1a2b3c.js", lineno: 1, colno: 88 }]);
  });

  it("lets nothing but events and transactions out: no replay, no session, no profile", () => {
    const header = { event_id: "0123456789abcdef0123456789abcdef" };
    for (const type of ["replay_event", "replay_recording", "session", "profile", "log", "attachment", "client_report"]) {
      expect(diagnosticEnvelope([header, [[{ type }, { secret: "Acme" }]]])).toBeNull();
    }
  });
});
