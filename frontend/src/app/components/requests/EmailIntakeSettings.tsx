"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { GlassCardUI, PillButtonUI, TextButtonUI } from "@mike/ui";
import type {
  EmailIntakeInbox,
  EmailIntakeMatter,
  EmailIntakeRuleKind,
  EmailIntakeSettings as Settings,
} from "@mike/contracts";
import { GuideTrigger } from "@/app/components/guides/GuideTrigger";
import { FieldLabel, FormTextInput, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import {
  addEmailIntakeRule,
  assignEmailIntakeMessage,
  connectEmailIntakeMailbox,
  deleteEmailIntakeRule,
  disconnectEmailIntakeMailbox,
  discardEmailIntakeMessage,
  getEmailIntakeInbox,
  getEmailIntakeSettings,
  listEmailIntakeMatters,
  testEmailIntakeMailbox,
  type EmailIntakeMailboxInput,
} from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";
import { cn } from "@/app/lib/utils";

const SELECT_CLASS = cn("h-10", FORM_CONTROL_GLASS_CLASS);
/** The codes the server answers for a mailbox or a rule, each with its own sentence in the catalog. */
const CODE_SENTENCES = {
  email_intake_auth_failed: "emailIntake.codes.auth",
  email_intake_tls_failed: "emailIntake.codes.tls",
  email_intake_unreachable: "emailIntake.codes.connect",
  email_intake_folder_missing: "emailIntake.codes.folder",
  email_intake_host_blocked: "emailIntake.codes.blocked",
  email_intake_invalid: "emailIntake.codes.invalid",
  email_intake_test_too_soon: "emailIntake.codes.tooSoon",
  email_intake_rule_exists: "emailIntake.codes.ruleExists",
  email_intake_rule_limit: "emailIntake.codes.ruleLimit",
  email_intake_matter_not_eligible: "emailIntake.codes.matterNotEligible",
  email_intake_unavailable: "emailIntake.codes.unavailable",
} as const;
type SentenceKey = (typeof CODE_SENTENCES)[keyof typeof CODE_SENTENCES];

const EMPTY_FORM = { host: "", port: "993", security: "tls" as "tls" | "starttls", username: "", password: "", authservId: "" };

/**
 * The firm's requests mailbox (docs/email-intake.md), in Ajustes del despacho >
 * General, for owners and administrators: connect one mailbox over IMAP, say
 * which matter a sender's mail is suggested for, and review every message
 * «Por revisar»: a lawyer accepts it (one click into the suggested matter, or
 * another matter) or discards it. LiTT reads and never replies; the app
 * password is never shown again.
 */
export function EmailIntakeSettings({ orgId }: { orgId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const mfa = useMfaStepUp();
  const headingId = useId();
  const formId = useId();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [matters, setMatters] = useState<EmailIntakeMatter[]>([]);
  const [inbox, setInbox] = useState<EmailIntakeInbox | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentence, setSentence] = useState<SentenceKey | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [rule, setRule] = useState<{ kind: EmailIntakeRuleKind; pattern: string; matterId: string }>({ kind: "domain", pattern: "", matterId: "" });
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [announcement, setAnnouncement] = useState("");

  const reload = useCallback(async () => {
    const [nextSettings, nextMatters, nextInbox] = await Promise.all([
      getEmailIntakeSettings(orgId),
      listEmailIntakeMatters(orgId),
      getEmailIntakeInbox(orgId),
    ]);
    setSettings(nextSettings);
    setMatters(nextMatters);
    setInbox(nextInbox);
  }, [orgId]);

  useEffect(() => {
    let current = true;
    reload().catch((error) => {
      if (!current) return;
      setFailed(true);
      notifyError(error, { action: tRef.current("emailIntake.couldNotLoad") });
    });
    return () => {
      current = false;
    };
  }, [reload]);

  async function run(action: () => Promise<void>, couldNot: "emailIntake.couldNotSave" | "emailIntake.couldNotConnect" = "emailIntake.couldNotSave") {
    if (busy) return;
    setBusy(true);
    setSentence(null);
    try {
      await action();
    } catch (error) {
      const code = errorCode(error);
      const known = code && code in CODE_SENTENCES ? CODE_SENTENCES[code as keyof typeof CODE_SENTENCES] : null;
      if (known) setSentence(known);
      else notifyError(error, { action: tRef.current(couldNot) });
    } finally {
      setBusy(false);
    }
  }

  const input = (): EmailIntakeMailboxInput => ({
    host: form.host.trim(),
    port: Number(form.port),
    security: form.security,
    username: form.username.trim(),
    password: form.password,
    ...(form.authservId.trim() ? { authserv_id: form.authservId.trim() } : {}),
  });
  const complete = form.host.trim() !== "" && form.username.trim() !== "" && form.password !== "" && Number.isInteger(Number(form.port)) && Number(form.port) > 0;

  const test = () =>
    run(async () => {
      await mfa.run(() => testEmailIntakeMailbox(orgId, input()));
      setAnnouncement(t("emailIntake.tested"));
    }, "emailIntake.couldNotConnect");
  const connect = () =>
    run(async () => {
      await mfa.run(() => connectEmailIntakeMailbox(orgId, input()));
      // The password is not kept in the page once it was sent.
      setForm(EMPTY_FORM);
      await reload();
      setAnnouncement(t("emailIntake.connectedAnnouncement"));
    }, "emailIntake.couldNotConnect");
  const disconnect = () =>
    run(async () => {
      await mfa.run(() => disconnectEmailIntakeMailbox(orgId));
      await reload();
      setAnnouncement(t("emailIntake.disconnectedAnnouncement"));
    });
  const addRule = () =>
    run(async () => {
      const matter = matters.find((candidate) => candidate.matter_id === rule.matterId);
      if (!matter) return;
      await mfa.run(() => addEmailIntakeRule(orgId, { kind: rule.kind, pattern: rule.pattern.trim(), project_id: matter.project_id, matter_id: matter.matter_id }));
      setRule({ ...rule, pattern: "" });
      await reload();
    });
  const removeRule = (ruleId: string) =>
    run(async () => {
      await mfa.run(() => deleteEmailIntakeRule(orgId, ruleId));
      await reload();
    });
  const assign = (messageId: string, chosen: EmailIntakeMatter | undefined) =>
    run(async () => {
      const matter = chosen;
      if (!matter) return;
      await mfa.run(() => assignEmailIntakeMessage(orgId, messageId, { project_id: matter.project_id, matter_id: matter.matter_id }));
      await reload();
      setAnnouncement(t("emailIntake.acceptedAnnouncement"));
    });
  const discard = (messageId: string) =>
    run(async () => {
      await mfa.run(() => discardEmailIntakeMessage(orgId, messageId));
      await reload();
      setAnnouncement(t("emailIntake.discardedAnnouncement"));
    });

  const mailbox = settings?.mailbox ?? null;
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: "America/Mexico_City" });

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      {mfa.popup}
      <div className="flex flex-wrap items-center gap-x-3">
        <SettingsHeading id={headingId}>{t("emailIntake.title")}</SettingsHeading>
        <GuideTrigger id="donna_email_intake" />
      </div>
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <div className="min-w-0 space-y-1">
            <SettingsDescription>{t("emailIntake.help")}</SettingsDescription>
            <SettingsDescription>{t("emailIntake.helpRules")}</SettingsDescription>
          </div>
        </SettingsRow>
        {failed ? (
          <SettingsRow layout="stacked">
            <p role="alert" className="text-sm text-red-700">
              {t("emailIntake.couldNotLoad")}
            </p>
          </SettingsRow>
        ) : !settings || !inbox ? (
          <SettingsRow layout="stacked">
            <div className="h-24 animate-pulse rounded-xl bg-app-surface" aria-hidden="true" />
          </SettingsRow>
        ) : (
          <>
            <SettingsRow layout="stacked">
              <div className="min-w-0 space-y-2">
                {mailbox ? (
                  <>
                    <p className="break-words text-sm text-gray-900">
                      {t("emailIntake.connected", { user: mailbox.username, host: mailbox.host })}
                    </p>
                    <p className="break-words text-sm text-gray-700">{t("emailIntake.trusted", { id: mailbox.authserv_id })}</p>
                    {mailbox.status === "error" && mailbox.last_error ? (
                      <p role="alert" className="text-sm text-red-700">
                        {t("emailIntake.notWorking", { reason: t(`emailIntake.reasons.${mailbox.last_error}`) })}
                      </p>
                    ) : (
                      <p className="text-sm text-gray-700">
                        {mailbox.last_polled_at ? t("emailIntake.lastRead", { when: when(mailbox.last_polled_at) }) : t("emailIntake.notReadYet")}
                      </p>
                    )}
                    <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void disconnect()}>
                      {t("emailIntake.disconnect")}
                    </TextButtonUI>
                    <SettingsDescription>{t("emailIntake.disconnectNote")}</SettingsDescription>
                    <h4 className="pt-2 text-xs font-medium text-gray-900">{t("emailIntake.replace")}</h4>
                  </>
                ) : null}
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${formId}-host`}>{t("emailIntake.host")}</FieldLabel>
                    <FormTextInput id={`${formId}-host`} value={form.host} maxLength={253} autoComplete="off" placeholder={t("emailIntake.hostPlaceholder")} disabled={busy} onChange={(e) => setForm({ ...form, host: e.target.value })} />
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${formId}-port`}>{t("emailIntake.port")}</FieldLabel>
                    <FormTextInput id={`${formId}-port`} inputMode="numeric" value={form.port} maxLength={5} disabled={busy} onChange={(e) => setForm({ ...form, port: e.target.value.replace(/\D/g, "") })} />
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${formId}-security`}>{t("emailIntake.security")}</FieldLabel>
                    <select
                      id={`${formId}-security`}
                      className={SELECT_CLASS}
                      value={form.security}
                      disabled={busy}
                      onChange={(e) => setForm({ ...form, security: e.target.value === "starttls" ? "starttls" : "tls" })}
                    >
                      <option value="tls">{t("emailIntake.securityTls")}</option>
                      <option value="starttls">{t("emailIntake.securityStarttls")}</option>
                    </select>
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${formId}-user`}>{t("emailIntake.username")}</FieldLabel>
                    <FormTextInput id={`${formId}-user`} value={form.username} maxLength={320} autoComplete="off" placeholder={t("emailIntake.usernamePlaceholder")} disabled={busy} onChange={(e) => setForm({ ...form, username: e.target.value })} />
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${formId}-password`}>{t("emailIntake.password")}</FieldLabel>
                    <FormTextInput id={`${formId}-password`} type="password" value={form.password} maxLength={512} autoComplete="new-password" disabled={busy} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={`${formId}-authserv`}>{t("emailIntake.authservId")}</FieldLabel>
                    <FormTextInput id={`${formId}-authserv`} value={form.authservId} maxLength={253} autoComplete="off" placeholder={t("emailIntake.authservIdPlaceholder")} disabled={busy} onChange={(e) => setForm({ ...form, authservId: e.target.value })} />
                  </div>
                </div>
                <SettingsDescription>{t("emailIntake.passwordHelp")}</SettingsDescription>
                <SettingsDescription>{t("emailIntake.authservIdHelp")}</SettingsDescription>
                {sentence ? (
                  <p role="alert" className="text-sm text-red-700">
                    {t(sentence)}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy || !complete} onClick={() => void test()}>
                    {t("emailIntake.test")}
                  </TextButtonUI>
                  <PillButtonUI type="button" tone="black" size="normal" className="pointer-coarse:min-h-11" disabled={busy || !complete} onClick={() => void connect()}>
                    {mailbox ? t("emailIntake.replaceAction") : t("emailIntake.connect")}
                  </PillButtonUI>
                </div>
              </div>
            </SettingsRow>

            <SettingsRow layout="stacked">
              <div className="min-w-0 space-y-2">
                <h4 className="text-xs font-medium text-gray-900">{t("emailIntake.rulesTitle")}</h4>
                <SettingsDescription>{t("emailIntake.rulesHelp")}</SettingsDescription>
                {settings.rules.length === 0 ? (
                  <p className="text-sm text-gray-700">{t("emailIntake.rulesNone")}</p>
                ) : (
                  <ul className="space-y-1" aria-label={t("emailIntake.rulesTitle")}>
                    {settings.rules.map((entry) => (
                      <li key={entry.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-gray-900">
                        <span className="min-w-0 break-words">
                          {t(entry.kind === "sender" ? "emailIntake.ruleSender" : "emailIntake.ruleDomain", { pattern: entry.pattern })}
                          {" → "}
                          {entry.matter_name ?? t("emailIntake.matterHidden")}
                        </span>
                        <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" aria-label={t("emailIntake.removeRule", { pattern: entry.pattern })} disabled={busy} onClick={() => void removeRule(entry.id)}>
                          {t("emailIntake.remove")}
                        </TextButtonUI>
                      </li>
                    ))}
                  </ul>
                )}
                {matters.length === 0 ? (
                  <SettingsDescription>{t("emailIntake.noMatters")}</SettingsDescription>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0">
                      <FieldLabel htmlFor={`${formId}-rule-kind`}>{t("emailIntake.ruleKind")}</FieldLabel>
                      <select id={`${formId}-rule-kind`} className={SELECT_CLASS} value={rule.kind} disabled={busy} onChange={(e) => setRule({ ...rule, kind: e.target.value === "sender" ? "sender" : "domain" })}>
                        <option value="domain">{t("emailIntake.kindDomain")}</option>
                        <option value="sender">{t("emailIntake.kindSender")}</option>
                      </select>
                    </div>
                    <div className="min-w-0 flex-1 basis-48">
                      <FieldLabel htmlFor={`${formId}-rule-pattern`}>{t("emailIntake.rulePattern")}</FieldLabel>
                      <FormTextInput id={`${formId}-rule-pattern`} value={rule.pattern} maxLength={320} disabled={busy} onChange={(e) => setRule({ ...rule, pattern: e.target.value })} />
                    </div>
                    <div className="min-w-0 flex-1 basis-48">
                      <FieldLabel htmlFor={`${formId}-rule-matter`}>{t("emailIntake.ruleMatter")}</FieldLabel>
                      <select id={`${formId}-rule-matter`} className={SELECT_CLASS} value={rule.matterId} disabled={busy} onChange={(e) => setRule({ ...rule, matterId: e.target.value })}>
                        <option value="">{t("emailIntake.chooseMatter")}</option>
                        {matters.map((matter) => (
                          <option key={matter.matter_id} value={matter.matter_id}>
                            {matter.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <PillButtonUI type="button" tone="black" size="normal" className="pointer-coarse:min-h-11" disabled={busy || rule.pattern.trim() === "" || rule.matterId === ""} onClick={() => void addRule()}>
                      {t("emailIntake.addRule")}
                    </PillButtonUI>
                  </div>
                )}
              </div>
            </SettingsRow>

            <SettingsRow layout="stacked">
              <div className="min-w-0 space-y-2">
                <h4 className="text-xs font-medium text-gray-900">{t("emailIntake.inboxTitle")}</h4>
                <SettingsDescription>{t("emailIntake.inboxHelp")}</SettingsDescription>
                {inbox.delivering > 0 ? (
                  <p role="status" className="text-sm text-gray-700">
                    {t("emailIntake.delivering", { count: inbox.delivering })}
                  </p>
                ) : null}
                {inbox.messages.length === 0 ? (
                  <p className="text-sm text-gray-700">{t("emailIntake.inboxNone")}</p>
                ) : (
                  <ul className="space-y-3" aria-label={t("emailIntake.inboxTitle")}>
                    {inbox.messages.map((message) => (
                      <li key={message.id} className="min-w-0 space-y-1">
                        <p className="break-words text-sm text-gray-900">{message.subject ?? t("emailIntake.noSubject")}</p>
                        <p className="break-words text-xs text-gray-700">
                          {message.from_address ?? t("emailIntake.noSender")} · {when(message.received_at)}
                        </p>
                        {message.attachment_names.length > 0 ? (
                          <p className="break-words text-xs text-gray-700">{t("emailIntake.attachments", { names: message.attachment_names.join(", ") })}</p>
                        ) : null}
                        {message.sender_verified ? null : <p className="text-xs text-gray-600">{t("emailIntake.unverified")}</p>}
                        {message.failure_code ? (
                          <p className="text-xs text-red-700">{t("emailIntake.returned", { reason: t(`emailIntake.failures.${message.failure_code}`) })}</p>
                        ) : null}
                        {message.suggested ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs text-gray-700">{t("emailIntake.suggestedFor", { matter: message.suggested.name })}</p>
                            <PillButtonUI
                              type="button"
                              tone="black"
                              size="normal"
                              className="pointer-coarse:min-h-11"
                              aria-label={t("emailIntake.acceptSuggestedFor", { subject: message.subject ?? t("emailIntake.noSubject"), matter: message.suggested.name })}
                              disabled={busy}
                              onClick={() => void assign(message.id, message.suggested ?? undefined)}
                            >
                              {t("emailIntake.acceptSuggested", { matter: message.suggested.name })}
                            </PillButtonUI>
                          </div>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={t("emailIntake.chooseMatterFor", { subject: message.subject ?? t("emailIntake.noSubject") })}
                            className={cn(SELECT_CLASS, "min-w-0 flex-1 basis-48")}
                            value={targets[message.id] ?? ""}
                            disabled={busy || matters.length === 0}
                            onChange={(e) => setTargets({ ...targets, [message.id]: e.target.value })}
                          >
                            <option value="">{t("emailIntake.chooseMatter")}</option>
                            {matters.map((matter) => (
                              <option key={matter.matter_id} value={matter.matter_id}>
                                {matter.name}
                              </option>
                            ))}
                          </select>
                          <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" disabled={busy || !targets[message.id]} onClick={() => void assign(message.id, matters.find((candidate) => candidate.matter_id === targets[message.id]))}>
                            {t("emailIntake.sendToMatter")}
                          </TextButtonUI>
                          <TextButtonUI type="button" size="sm" className="pointer-coarse:min-h-11" aria-label={t("emailIntake.discardFor", { subject: message.subject ?? t("emailIntake.noSubject") })} disabled={busy} onClick={() => void discard(message.id)}>
                            {t("emailIntake.discard")}
                          </TextButtonUI>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <p role="status" className="sr-only">
                  {announcement}
                </p>
              </div>
            </SettingsRow>
          </>
        )}
      </GlassCardUI>
    </section>
  );
}
