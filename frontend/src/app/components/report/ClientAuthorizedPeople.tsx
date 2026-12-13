"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Users } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientAuthorizedPerson } from "@mike/contracts";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { EmptyState } from "@/app/components/ui/empty-state";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { useClientAuthorizedPeople } from "@/app/hooks/useClientAuthorizedPeople";
import { errorCode, notifyError } from "@/app/lib/userFacingError";

/**
 * «Quién puede preguntar» (docs/client-library.md): the people of the client a lawyer of the retainer matter
 * authorized to ask the assistant. Each has a name, a position (optional), the last four digits of their
 * WhatsApp number (the number itself is never shown again), who authorized them and when, and the date their
 * authorization ends: 12 months after it was added or last reconfirmed. An expired person does not count as
 * authorized until a lawyer reconfirms them with one click. Owners and editors who are not in training
 * change the list; every other member who may open «Para el cliente» reads it.
 */
export function ClientAuthorizedPeople({ projectId }: { projectId: string }) {
  const t = useTranslations("clientAuthorized");
  const format = useFormatter();
  const { state, reload, add, remove, reconfirm, invite } = useClientAuthorizedPeople(projectId, true);
  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [number, setNumber] = useState("");
  const [email, setEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The row's own button leaves or changes when its change lands, so focus goes to the section's heading.
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (focusRequest) heading.current?.focus();
  }, [focusRequest]);
  const settled = (message: string) => {
    setNotice(message);
    setFocusRequest((count) => count + 1);
  };
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
  const moment = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setAdding(true);
    setFieldError(null);
    setNotice(null);
    try {
      await add({ name: name.trim(), role_title: roleTitle.trim() || null, whatsapp_number: number.trim() || null, email: email.trim() || null });
      setName("");
      setRoleTitle("");
      setNumber("");
      setEmail("");
      settled(t("added"));
    } catch (error) {
      // The refusals a lawyer can fix by changing what they typed are said by the form; any other failure goes to the notifier.
      const code = errorCode(error);
      if (code === "client_person_number_invalid") setFieldError(t("error.number"));
      else if (code === "client_person_duplicate") setFieldError(t("error.duplicate"));
      else if (code === "client_person_email_invalid") setFieldError(t("error.email"));
      else if (code === "client_person_email_duplicate") setFieldError(t("error.emailDuplicate"));
      else if (code === "client_person_contact_required") setFieldError(t("error.contact"));
      else if (code === "client_people_limit") setFieldError(t("error.limit"));
      else notifyError(error, { action: t("couldNotAdd") });
    } finally {
      setAdding(false);
    }
  }

  async function act(person: ClientAuthorizedPerson, change: "remove" | "reconfirm" | "invite") {
    setBusy(person.person_id);
    setNotice(null);
    try {
      if (change === "remove") await remove(person.person_id);
      else if (change === "reconfirm") await reconfirm(person.person_id);
      else await invite(person.person_id);
      settled(
        change === "remove"
          ? t("removed", { name: person.name })
          : change === "reconfirm"
            ? t("reconfirmed", { name: person.name })
            : t("invited", { email: person.email ?? "" }),
      );
    } catch (error) {
      notifyError(error, {
        action: change === "remove" ? t("couldNotRemove") : change === "reconfirm" ? t("couldNotReconfirm") : t("couldNotInvite"),
        onRetry: () => void act(person, change),
      });
    } finally {
      setBusy(null);
    }
  }

  if (state.status === "hidden") return null;

  const panel = `${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`;
  if (state.status === "loading")
    return (
      <section className={`${panel} space-y-4`} aria-busy="true" aria-label={t("loading")}>
        {[0, 1].map((row) => (
          <div key={row} className="space-y-2" aria-hidden="true">
            <div className="h-4 w-1/3 animate-pulse rounded bg-app-surface" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-app-surface" />
          </div>
        ))}
      </section>
    );
  if (state.status === "failed")
    return (
      <section className={panel} role="alert">
        <p className="text-sm text-red-700">{t("couldNotLoad")}</p>
        <PillButtonUI type="button" tone="white" size="sm" onClick={reload}>
          {t("retry")}
        </PillButtonUI>
      </section>
    );

  const { list } = state;
  return (
    <section aria-labelledby="client-authorized-title" className={panel}>
      <div className="min-w-0">
        <h2 id="client-authorized-title" ref={heading} tabIndex={-1} className="font-serif text-lg text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {t("title")}
        </h2>
        <p className="mt-1 text-sm text-gray-600">{t("subtitle")}</p>
      </div>
      {!list.can_write ? <p className="text-sm text-gray-600">{t("readOnly")}</p> : null}
      {notice ? (
        <p role="status" className="text-sm text-gray-900">
          {notice}
        </p>
      ) : null}

      {list.people.length === 0 ? (
        <EmptyState icon={<Users />} title={t("none.title")} description={t("none.description")} />
      ) : (
        <ul className="space-y-4">
          {list.people.map((person) => {
            const expired = person.status === "expired";
            const status = person.invitation.status;
            // Why the invitation cannot be sent now, said next to the disabled button.
            const blocked = !list.client_accounts.enabled
              ? t("inviteBlocked.switchOff")
              : !list.client_accounts.mail_available
                ? t("inviteBlocked.mail")
                : status === "closed"
                  ? t("inviteBlocked.closed")
                  : expired
                    ? t("inviteBlocked.expired")
                    : null;
            const resend = status === "sent" || status === "expired";
            return (
              <li key={person.person_id} className="min-w-0 space-y-1 text-sm text-gray-800">
                <p className="break-words font-medium text-gray-900">
                  {person.name}
                  {person.role_title ? <span className="font-normal text-gray-600"> · {person.role_title}</span> : null}
                </p>
                <p className="text-xs text-gray-700">
                  {person.phone_last4 ? (
                    <span aria-label={t("numberEnding", { digits: person.phone_last4 })}>{t("numberMasked", { digits: person.phone_last4 })}</span>
                  ) : (
                    t("numberNone")
                  )}
                </p>
                {person.email ? <p className="break-all text-xs text-gray-700">{t("emailLine", { email: person.email })}</p> : null}
                <p className="break-words text-xs text-gray-700">
                  {!person.email
                    ? t("invitation.noEmail")
                    : status === "sent"
                      ? t("invitation.sent", { sent: moment(person.invitation.sent_at!), expires: moment(person.invitation.expires_at!) })
                      : status === "expired"
                        ? t("invitation.expired", { date: moment(person.invitation.expires_at!) })
                        : t(`invitation.${status}`)}
                </p>
                <p className="break-words text-xs text-gray-500">
                  {t("authorizedBy", {
                    name: person.confirmed_by_name ?? t("unknownPerson"),
                    date: day(person.confirmed_at),
                  })}
                </p>
                <p className={`break-words text-xs ${expired ? "font-medium text-red-700" : "text-gray-700"}`}>
                  {expired ? t("expiredOn", { date: day(person.expires_at) }) : t("expiresOn", { date: day(person.expires_at) })}
                </p>
                {list.can_write ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {person.email ? (
                      <>
                        <PillButtonUI
                          type="button"
                          tone="white"
                          size="sm"
                          disabled={busy !== null || blocked !== null}
                          aria-describedby={blocked ? `client-invite-blocked-${person.person_id}` : undefined}
                          aria-label={t(resend ? "inviteAction.resendNamed" : "inviteAction.inviteNamed", { name: person.name })}
                          onClick={() => void act(person, "invite")}
                        >
                          {t(resend ? "inviteAction.resend" : "inviteAction.invite")}
                        </PillButtonUI>
                        {blocked ? (
                          <p id={`client-invite-blocked-${person.person_id}`} className="basis-full break-words text-xs text-gray-500">
                            {blocked}
                          </p>
                        ) : null}
                      </>
                    ) : null}
                    <PillButtonUI type="button" tone={expired ? "black" : "white"} size="sm" disabled={busy !== null} onClick={() => void act(person, "reconfirm")}>
                      {busy === person.person_id ? t("working") : t("action.reconfirm")}
                    </PillButtonUI>
                    <PillButtonUI type="button" tone="white" size="sm" disabled={busy !== null} aria-label={t("action.removeNamed", { name: person.name })} onClick={() => void act(person, "remove")}>
                      {t("action.remove")}
                    </PillButtonUI>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {list.can_write ? (
        <form onSubmit={(event) => void submit(event)} className="space-y-3 border-t border-gray-200 pt-4" aria-label={t("form.title")}>
          <h3 className="text-sm font-medium text-gray-900">{t("form.title")}</h3>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <FieldLabel htmlFor="client-person-name">{t("form.name")}</FieldLabel>
              <FormTextInput id="client-person-name" value={name} maxLength={120} required autoComplete="off" disabled={adding} onChange={(event) => setName(event.target.value)} />
            </div>
            <div>
              <FieldLabel htmlFor="client-person-role">{t("form.roleTitle")}</FieldLabel>
              <FormTextInput id="client-person-role" value={roleTitle} maxLength={120} autoComplete="off" disabled={adding} placeholder={t("form.roleTitleHint")} onChange={(event) => setRoleTitle(event.target.value)} />
            </div>
            <div>
              <FieldLabel htmlFor="client-person-number">{t("form.number")}</FieldLabel>
              <FormTextInput
                id="client-person-number"
                type="tel"
                inputMode="tel"
                value={number}
                maxLength={40}
                autoComplete="off"
                disabled={adding}
                placeholder={t("form.numberHint")}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? "client-person-error" : "client-person-number-help"}
                onChange={(event) => {
                  setNumber(event.target.value);
                  setFieldError(null);
                }}
              />
            </div>
            <div>
              <FieldLabel htmlFor="client-person-email">{t("form.email")}</FieldLabel>
              <FormTextInput
                id="client-person-email"
                type="email"
                inputMode="email"
                value={email}
                maxLength={254}
                autoComplete="off"
                disabled={adding}
                placeholder={t("form.emailHint")}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? "client-person-error" : "client-person-number-help"}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setFieldError(null);
                }}
              />
            </div>
          </div>
          <p id="client-person-number-help" className="text-xs text-gray-500">
            {t("form.contactHelp")} {t("form.numberHelp")}
          </p>
          {fieldError ? (
            <p id="client-person-error" role="alert" className="text-sm text-red-700">
              {fieldError}
            </p>
          ) : null}
          <PillButtonUI type="submit" tone="black" size="sm" disabled={adding || !name.trim() || (!number.trim() && !email.trim())}>
            {adding ? t("working") : t("form.submit")}
          </PillButtonUI>
        </form>
      ) : null}
    </section>
  );
}
