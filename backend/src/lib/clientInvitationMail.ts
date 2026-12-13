// The email of an invitation to a client account (docs/client-accounts.md, C7-3).
//
// LiTT holds no mail credentials in the backend: its only sender today is the identity service's own SMTP
// (lib/inviteEmail.ts, GoTrue's invite and recovery templates), and those templates belong to a FIRM user's account:
// an invitation sent through them would create a sign-in identity, which a client's person is not. So the message is built
// here and handed to ONE transport that a deployment registers (the existing sender's account, once the owner approves
// how); with none registered, `clientInvitationMailAvailable()` is false and no invitation is created. No provider is added.
//
// The text says only the firm's name: no matter, no document, no question. The link carries the one-use token.

export type ClientInvitationMail = {
  to: string;
  firmName: string;
  /** The page of the invitation on the app's own origin, token included. */
  link: string;
  expiresAt: Date;
};
export type ClientInvitationMessage = { subject: string; text: string };
export type ClientInvitationTransport = (message: ClientInvitationMessage & { to: string }) => Promise<void>;

export type ClientInvitationLocale = "es-MX" | "en-US";

type Catalog = {
  subject: (firm: string) => string;
  text: (firm: string, link: string, expires: string) => string;
};

/** The wording in both languages (same keys, same facts). The email goes out in es-MX: the person's language is not known. */
export const CLIENT_INVITATION_MAIL_CATALOG: Record<ClientInvitationLocale, Catalog> = {
  "es-MX": {
    subject: (firm) => `${firm} te invita a su portal de clientes en LiTT`,
    text: (firm, link, expires) =>
      [
        "Hola,",
        "",
        `${firm} te invitó a crear tu acceso al portal de clientes en LiTT.`,
        "",
        `Abre este enlace para continuar. Es de un solo uso y vence el ${expires}:`,
        link,
        "",
        "Si no esperabas este correo, ignóralo: no pasa nada hasta que abras el enlace.",
        "",
        "LiTT",
      ].join("\n"),
  },
  "en-US": {
    subject: (firm) => `${firm} invites you to its client portal on LiTT`,
    text: (firm, link, expires) =>
      [
        "Hello,",
        "",
        `${firm} invited you to set up your access to the client portal on LiTT.`,
        "",
        `Open this link to continue. It can be used once and expires on ${expires}:`,
        link,
        "",
        "If you were not expecting this email, ignore it: nothing happens until you open the link.",
        "",
        "LiTT",
      ].join("\n"),
  },
};

const ZONE = "America/Mexico_City";

export function renderClientInvitationMail(
  mail: Pick<ClientInvitationMail, "firmName" | "link" | "expiresAt">,
  locale: ClientInvitationLocale = "es-MX",
): ClientInvitationMessage {
  const expires = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: ZONE }).format(mail.expiresAt);
  const catalog = CLIENT_INVITATION_MAIL_CATALOG[locale];
  return { subject: catalog.subject(mail.firmName), text: catalog.text(mail.firmName, mail.link, expires) };
}

let transport: ClientInvitationTransport | null = null;

/** A deployment's one way to send the message; `null` removes it. */
export function registerClientInvitationTransport(next: ClientInvitationTransport | null): void {
  transport = next;
}

/** Whether an invitation can be sent at all now. With no transport, the service creates nothing. */
export function clientInvitationMailAvailable(): boolean {
  return transport !== null;
}

/** The page of an invitation, on the app's own origin (the same FRONTEND_URL the other emails use). */
export function clientInvitationLink(token: string): string {
  const origin = (process.env.FRONTEND_URL ?? "http://localhost:3000").trim();
  return new URL(`/client/invitation/${token}`, origin).toString();
}

/** True only when the transport accepted the message. Never throws, and never logs the address, the link or the token. */
export async function sendClientInvitationMail(mail: ClientInvitationMail): Promise<boolean> {
  if (!transport) return false;
  try {
    await transport({ to: mail.to, ...renderClientInvitationMail(mail) });
    return true;
  } catch {
    return false;
  }
}
