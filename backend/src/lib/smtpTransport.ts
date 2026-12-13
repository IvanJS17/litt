// The transport of the client invitation email (lib/clientInvitationMail.ts): the SAME SMTP account LiTT already uses for
// system email, sent from the backend. It is registered at startup only when every setting below is present; with any of them
// missing, invitations by email stay off (the service refuses them) and nothing else changes. No address, link, token or
// password is ever logged here.
//
//   LITT_SMTP_HOST, LITT_SMTP_PORT, LITT_SMTP_USER, LITT_SMTP_PASS, LITT_SMTP_FROM   required, all five
//   LITT_SMTP_SENDER_NAME                                                            optional, «LiTT» by default
//
// Port 465 is implicit TLS; any other port (587) requires STARTTLS and never falls back to plain text. Every wait is bounded.
import nodemailer from "nodemailer";
import { registerClientInvitationTransport, type ClientInvitationTransport } from "./clientInvitationMail";

export const SMTP_TIMEOUT_MS = 15_000;

export type SmtpConfig = {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  senderName: string;
};

type Env = Record<string, string | undefined>;

/** The settings, or null when any required one is missing or the port is not a port. */
export function smtpConfigFromEnv(env: Env = process.env): SmtpConfig | null {
  const read = (name: string) => env[name]?.trim() || "";
  const host = read("LITT_SMTP_HOST");
  const portText = read("LITT_SMTP_PORT");
  const user = read("LITT_SMTP_USER");
  const pass = env.LITT_SMTP_PASS ?? "";
  const from = read("LITT_SMTP_FROM");
  const port = /^\d{1,5}$/.test(portText) ? Number(portText) : 0;
  if (!host || !user || !pass.trim() || !from || port < 1 || port > 65_535) return null;
  return { host, port, user, pass, from, senderName: read("LITT_SMTP_SENDER_NAME") || "LiTT" };
}

/** What nodemailer is given for these settings. */
export function smtpTransportOptions(config: SmtpConfig) {
  return {
    host: config.host,
    port: config.port,
    // 465: TLS from the first byte. Otherwise the server must offer STARTTLS and the session is not used without it.
    secure: config.port === 465,
    ...(config.port === 465 ? {} : { requireTLS: true }),
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  };
}

export function createSmtpInvitationTransport(config: SmtpConfig): ClientInvitationTransport {
  const transporter = nodemailer.createTransport(smtpTransportOptions(config));
  return async ({ to, subject, text }) => {
    await transporter.sendMail({ from: { name: config.senderName, address: config.from }, to, subject, text });
  };
}

/** Registers the transport when the settings are all there. Returns whether invitations by email are on. */
export function registerSmtpInvitationTransport(env: Env = process.env): boolean {
  const config = smtpConfigFromEnv(env);
  if (!config) return false;
  registerClientInvitationTransport(createSmtpInvitationTransport(config));
  return true;
}
