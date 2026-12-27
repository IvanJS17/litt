import { describe, expect, it } from "vitest";
import { loadMessages } from "@litt/i18n";
import { clientLocale, clientTranslator, configureClientLocale } from "@mike/client";
import { createFormatter } from "use-intl";
import type { AuditEvent } from "@/app/lib/mikeApi";
import * as audit from "./auditPresentation";
import { auditSubjectEmail } from "./auditPresentation";

// The presentation helpers take the component's `t` and formatter. A test has
// no component, so it hands them the client translator at the moment of the
// call (a test may switch language half way) and a formatter for that locale.
const t = ((key: string, values?: Record<string, unknown>) =>
  (clientTranslator() as unknown as (k: string, v?: unknown) => string)(
    key,
    values,
  )) as audit.AuditTranslate;
const format = () =>
  createFormatter({ locale: clientLocale(), timeZone: "America/Mexico_City" });
const auditAction = (e: AuditEvent) => audit.auditAction(e, t);
const auditActor = (e: AuditEvent) => audit.auditActor(e, t);
const auditDestination = (e: AuditEvent) => audit.auditDestination(e, t);
const auditDetailFields = (e: AuditEvent) =>
  audit.auditDetailFields(e, t, format());
const auditSubject = (e: AuditEvent) => audit.auditSubject(e, t);
const auditSummary = (e: AuditEvent, personal: boolean) =>
  audit.auditSummary(e, personal, t);
const auditTimestamp = (value: string, exact: boolean) =>
  audit.auditTimestamp(value, exact, t, format());

const event: AuditEvent = {
  id: "event",
  action: "org.member.role_changed",
  title: "jamie@example.com",
  status: "completed",
  created_at: "2026-10-14T02:42:00Z",
  user_display_name: "Alex Chen",
  user_email: "alex@example.com",
  surface: "organization",
  project_id: null,
  chat_id: null,
  document_id: null,
  review_id: null,
  model: null,
  detail: {
    previous_role: "member",
    role: "admin",
    target_user_id: "target-id",
  },
};

describe("audit event presentation", () => {
  it("never shows a raw action or surface name, and names a provider by its name", () => {
    for (const action of ["user.terms_accepted", "person_load.read", "request_counts.read", "llm.egress", "something.new"]) {
      const shown = auditAction({ ...event, action });
      expect(shown, action).not.toMatch(/[._]/);
    }
    expect(auditAction({ ...event, action: "something.new" })).toBe("System action");
    expect(audit.auditSurfaceLabel("user", t)).toBe("Account");
    expect(audit.auditSurfaceLabel("training_contrast", t)).toBe("System");
    expect(
      auditSubject({ ...event, action: "llm.egress", title: null, detail: { provider: "claude" } }).name,
    ).toBe("Anthropic (Claude)");
    expect(
      auditSubject({ ...event, action: "llm.egress", title: null, detail: { provider: "custom" } }).name,
    ).toBe("OpenAI-compatible endpoint");
    expect(
      auditSubject({ ...event, action: "llm.egress", title: null, detail: { provider: "typesafe" } }).name,
    ).toBe("Typesafe");
  });

  it("names the workspace a personal activity row happened in", () => {
    const workspace = (e: Partial<AuditEvent>) => audit.auditWorkspace({ ...event, ...e }, t);
    expect(workspace({ org_id: null })).toBe("Personal");
    expect(workspace({ org_id: "org-a", org_name: " Acme LLP " })).toBe("Acme LLP");
    // A purged organization is still an organization, never Personal.
    expect(workspace({ org_id: "org-a", org_name: null })).toBe("Organization");
  });

  it.each(["org.member.role_changed", "org.invite.created", "org.private_content.permission_changed"])("prefers the affected person's name for %s and retains the recorded email", (action) => {
    const named = { ...event, action, affected_user_display_name: " Jamie Morgan " };
    expect(auditSubject(named).name).toBe("Jamie Morgan");
    expect(auditSubjectEmail(named)).toBe("jamie@example.com");
    expect(auditSubject({ ...named, affected_user_display_name: " " }).name).toBe("jamie@example.com");
    const erased = { ...event, action, affected_user_deleted: true };
    expect(auditSubject(erased).name).toBe("Deleted user");
    expect(auditSubjectEmail(erased)).toBeNull();
  });
  it("never replaces an affected document's title with a person's name", () => {
    const document = { ...event, action: "document.edited", title: "NDA.docx", affected_user_display_name: "Jamie Morgan" };
    expect(auditSubject(document).name).toBe("NDA.docx");
    expect(auditSubjectEmail(document)).toBeNull();
  });
  it("distinguishes the actor, affected member, and recorded role change", () => {
    expect(auditActor(event)).toBe("Alex Chen");
    expect(auditSubject(event)).toEqual({
      type: "Member",
      name: "jamie@example.com",
      context: "Organization",
    });
    expect(auditDetailFields(event)).toEqual([
      { label: "Role", value: "Member → Admin" },
    ]);
    expect(auditSummary(event, false)).toBe(
      "Alex Chen changed the organization role for jamie@example.com.",
    );
    expect(auditSummary(event, true)).toMatch(/^You changed/);
  });
  it("does not invent previous values or expose identifiers as names", () => {
    expect(auditDetailFields({ ...event, detail: { role: "admin" } })).toEqual([
      { label: "Role", value: "Admin" },
    ]);
    expect(
      auditSubject({
        ...event,
        title: "00000000-0000-4000-8000-000000000001",
        detail: {},
      }).name,
    ).toBe("-");
    expect(auditSubject({ ...event, title: null, detail: null }).name).toBe(
      "-",
    );
    expect(
      auditDestination({ ...event, title: null, detail: null }),
    ).toBeNull();
  });
  it("presents invitation recipients and invited roles", () => {
    const invite = {
      ...event,
      action: "org.invite.created",
      detail: { role: "member" },
    };
    expect(auditAction(invite)).toBe("Invitation sent");
    expect(auditSubject(invite).type).toBe("Recipient");
    expect(auditDetailFields(invite)).toEqual([
      { label: "Invited role", value: "Member" },
    ]);
  });
  it("labels a personal-keys permission change with its capability and verdict", () => {
    const change = (capability: string, allowed: boolean) => ({
      ...event,
      action: "org.personal_api_keys.policy_changed",
      detail: { capability, allowed },
    });
    expect(auditAction(change("web_search", false))).toBe("Personal keys permission changed");
    expect(auditDetailFields(change("web_search", false))).toEqual([
      { label: "Kind of key", value: "Web search" },
      { label: "Allowed", value: "No" },
    ]);
    expect(auditDetailFields(change("scan", true))).toEqual([
      { label: "Kind of key", value: "Scan reading (LandingAI)" },
      { label: "Allowed", value: "Yes" },
    ]);
    expect(auditDetailFields(change("ai", true))[0].value).toBe("AI models");
    // Rows written before the split keep their words.
    expect(auditAction({ ...event, action: "org.personal_api_keys.blocked" })).toBe("Personal keys blocked");
  });
  it("uses recorded context without loading private project names", () => {
    expect(
      auditSubject({
        ...event,
        action: "document.uploaded",
        title: "NDA.docx",
        detail: { project_name: "Acquisition", organization_name: "Acme" },
      }),
    ).toEqual({
      type: "Document",
      name: "NDA.docx",
      context: "Acme · Acquisition",
    });
  });
  it("labels playbook activity like the other surfaces instead of generating labels", () => {
    const run = {
      ...event,
      action: "playbook.run",
      title: "negotiation-guide",
      surface: "playbooks",
      detail: { playbook_id: "pb-1", run_id: "run-1", scope: "full" },
    };
    expect(auditAction(run)).toBe("Playbook review run");
    expect(auditSubject(run).type).toBe("Playbook run");
    expect(auditSubject({ ...run, action: "playbook.replaced" }).type).toBe(
      "Playbook",
    );
    const failed = { ...run, status: "failed" };
    expect(auditAction(failed)).toBe("Playbook review");
    expect(auditSummary(failed, false)).toBe("Playbook review failed.");
    expect(auditAction({ ...run, action: "playbook.run.deleted" })).toBe(
      "Playbook run deleted",
    );
    expect(auditAction({ ...run, action: "playbook.marked_ready" })).toBe(
      "Playbook marked as ready",
    );
  });

  it("names a firm-profile change and the fields that changed, never their text", async () => {
    const changed = {
      ...event,
      action: "org.profile.updated",
      title: null,
      detail: { org_id: "o", changed_fields: ["description", "hq_city", "bogus"] },
    };
    expect(auditAction(changed)).toBe("Firm profile updated");
    expect(auditDetailFields(changed)).toEqual([
      { label: "Fields changed", value: "Description, Headquarters city" },
    ]);
    expect(auditDetailFields({ ...changed, detail: { org_id: "o", changed_fields: [] } })).toEqual([]);
    expect(auditDetailFields({ ...changed, detail: null })).toEqual([]);
    // Names inherited from Object.prototype are not profile fields (P-197-R1).
    expect(
      auditDetailFields({
        ...changed,
        detail: { org_id: "o", changed_fields: ["constructor", "toString", "hq_city"] },
      }),
    ).toEqual([{ label: "Fields changed", value: "Headquarters city" }]);
    configureClientLocale("es-MX", await loadMessages("es-MX"));
    try {
      expect(auditAction(changed)).toBe("Perfil del despacho actualizado");
      expect(auditDetailFields(changed)).toEqual([
        { label: "Campos modificados", value: "Descripción, Ciudad de la sede" },
      ]);
    } finally {
      configureClientLocale("en-US", await loadMessages("en-US"));
    }
  });

  it("presents an organization rename with its previous name, and a created project with its link", async () => {
    const renamed = {
      ...event,
      action: "org.renamed",
      title: "Acme Partners",
      detail: { previous_name: "Acme LLP", name: "Acme Partners" },
    };
    expect(auditAction(renamed)).toBe("Organization renamed");
    expect(auditSubject(renamed).type).toBe("Organization");
    expect(auditDetailFields(renamed)).toEqual([{ label: "Previous name", value: "Acme LLP" }]);
    const created = { ...event, action: "project.created", title: "Matter 12", surface: "project", project_id: "p-1", detail: null };
    expect(auditAction(created)).toBe("Project created");
    expect(auditSubject(created)).toMatchObject({ type: "Project", name: "Matter 12" });
    expect(auditDestination(created)).toEqual({ href: "/projects/p-1", label: "Open project" });
    configureClientLocale("es-MX", await loadMessages("es-MX"));
    try {
      expect(auditAction(renamed)).toBe("Despacho renombrado");
      expect(auditDetailFields(renamed)[0].label).toBe("Nombre anterior");
    } finally {
      configureClientLocale("en-US", await loadMessages("en-US"));
    }
  });

  it("labels a pupil ended by a role change, with the person and the roles", async () => {
    const ended = {
      ...event,
      action: "training.pupil_ended_by_role",
      detail: { org_id: "o", target_user_id: "u", previous_role: "member", role: "admin" },
    };
    expect(auditAction(ended)).toBe("Training pupil ended by role change");
    expect(auditSubject(ended).type).toBe("Member");
    expect(auditDetailFields(ended)).toEqual([
      { label: "Previous role", value: "Member" },
      { label: "Role", value: "Admin" },
    ]);
    configureClientLocale("es-MX", await loadMessages("es-MX"));
    try {
      expect(auditAction(ended)).toBe("Fin de la formación de un pasante por cambio de rol");
    } finally {
      configureClientLocale("en-US", await loadMessages("en-US"));
    }
  });

  it("speaks Spanish through the configured client translator", async () => {
    configureClientLocale("es-MX", await loadMessages("es-MX"));
    expect(auditAction({ ...event, action: "playbook.marked_ready" })).toBe(
      "Playbook marcado como listo",
    );
    expect(auditAction({ ...event, action: "playbook.model_unmarked" })).toBe(
      "Marca de modelo retirada",
    );
    expect(auditActor({ ...event, user_deleted: true })).not.toBe("Deleted user");
    expect(auditSubject(event).type).not.toBe("Member");
  });

  it("names a download, of one document or of a ZIP", () => {
    const download = { ...event, action: "document.downloaded", title: "NDA.docx", surface: "web" };
    expect(auditAction(download)).toBe("Document downloaded");
    expect(auditSummary(download, true)).toBe("You downloaded NDA.docx.");
    expect(auditSummary({ ...download, title: null }, true)).toBe("Document downloaded by you");
    expect(auditAction({ ...download, status: "failed" })).toBe("Document download");
  });
  it("keeps failed actions from reading as successful changes", () => {
    const failed = { ...event, action: "document.uploaded", status: "failed" };
    expect(auditAction(failed)).toBe("Document upload");
    expect(auditSummary(failed, false)).toBe("Document upload failed.");
    expect(auditSummary({ ...failed, status: "cancelled" }, false)).toBe(
      "Document upload was cancelled.",
    );
  });
  it("keeps zero counts and false values but leaves unknown metadata out of primary details", () => {
    expect(
      auditDetailFields({
        ...event,
        action: "org.router_models.updated",
        detail: { model_count: 0, secret_id: "id" },
      }),
    ).toEqual([{ label: "Models available", value: "0" }]);
    expect(
      auditDetailFields({
        ...event,
        action: "org.api_key.disabled",
        detail: { enabled: false },
      }),
    ).toEqual([{ label: "Enabled", value: "No" }]);
  });
  it("does not send Word chat ids to web chat routes", () => {
    expect(
      auditDestination({ ...event, surface: "word", chat_id: "word-chat" }),
    ).toBeNull();
    expect(
      auditDestination({
        ...event,
        surface: "project",
        project_id: "p",
        chat_id: "c",
      })?.href,
    ).toBe("/projects/p/assistant/chat/c");
  });
  it("handles missing identities and provides an exact timestamp with seconds and timezone", () => {
    expect(auditActor({ ...event, user_display_name: null })).toBe(
      "alex@example.com",
    );
    expect(
      auditActor({ ...event, user_display_name: null, user_email: null }),
    ).toBe("Unknown user");
    // An erased account has no profile left: it reads as deleted, whatever
    // an older audit row recorded.
    expect(
      auditActor({
        ...event,
        user_display_name: null,
        user_email: null,
        user_deleted: true,
      }),
    ).toBe("Deleted user");
    expect(auditTimestamp(event.created_at, true)).toBe(
      new Date(event.created_at).toLocaleString("en-US", {
        timeZone: "America/Mexico_City",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
      }),
    );
  });
});

describe("filter options", () => {
  it("offer one option per label, the names from before the rename left to the server", () => {
    for (const labels of [audit.auditActionFilterLabels(t), audit.auditSurfaceFilterLabels(t)]) {
      const values = Object.values(labels);
      expect(new Set(values).size).toBe(values.length);
    }
    expect(Object.keys(audit.auditActionFilterLabels(t))).toContain("skill.applied");
    expect(Object.keys(audit.auditActionFilterLabels(t))).not.toContain("workflow.applied");
    expect(Object.keys(audit.auditSurfaceFilterLabels(t))).toContain("skills");
    expect(Object.keys(audit.auditSurfaceFilterLabels(t))).not.toContain("workflows");
  });

  it("still name a row recorded with the old values by the current label", () => {
    const labels = audit.auditActionLabels(t);
    expect(labels["workflow.applied"]).toBe(labels["skill.applied"]);
    const surfaces = audit.auditSurfaceLabels(t);
    expect(surfaces.workflows).toBe(surfaces.skills);
  });
});
