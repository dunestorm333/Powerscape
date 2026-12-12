import { createTransport } from "nodemailer";
import { DEFAULT_APP_NAME } from "@powerscape/shared";
import type { Config, MailSettings } from "../config.js";
import { isAuthRejection, MailOAuthTokens } from "./mailOAuth.js";

/** One finished message, addressed and ready for a transport. */
export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** How a message leaves this process: an SMTP relay, or the recording transport used by tests. */
export interface MailTransport {
  send(mail: OutgoingMail): Promise<void>;
}

/** What a send produced: did the message leave, and if not, the failure to show the admin. */
export interface SendOutcome {
  sent: boolean;
  error?: string;
}

export interface InvitationMail {
  to: string;
  /** The full sign-up link; it is put in the message but never logged. */
  inviteUrl: string;
  /** Who sent the invitation; null for the bootstrap, which nobody invited. */
  invitedBy: string | null;
  /** The workspaces the invitee joins, "Name (admin)" for an admin membership; empty for the bootstrap. */
  workspaces: string[];
  /** ISO timestamp; the mail says the date the link expires on. */
  expiresAt: string;
}

export interface PasswordResetMail {
  to: string;
  /** The full reset link; it is put in the message but never logged. */
  resetUrl: string;
}

export interface EmailChangeMail {
  /** The new address: the confirmation goes here. */
  to: string;
  /** The account's current address, named so the reader knows which account is meant. */
  currentEmail: string;
  /** The full confirmation link; it is put in the message but never logged. */
  confirmUrl: string;
}

/** The notice to the old address once the change went through. */
export interface EmailChangedMail {
  /** The address the account no longer uses. */
  to: string;
  newEmail: string;
}

/** One notification, emailed: the bell's wording and the place it opens. */
export interface NotificationMail {
  to: string;
  /** The notification's title, as the bell shows it; the subject line. */
  title: string;
  /** The bell's secondary line, or null. */
  detail: string | null;
  /** PUBLIC_URL + where the bell opens it; null when it names no place. */
  url: string | null;
  /** PUBLIC_URL + the Profile's Notifications section, for the footer. */
  settingsUrl: string;
}

/**
 * Outbound mail for invitations and password resets, and notifications. One transport-agnostic
 * interface over SMTP (nodemailer); tests and development swap in a recording transport. Every
 * method is safe to call on a disabled service — it does nothing and reports `sent: false` — so
 * routes do not branch on the configuration: they always attempt the send, and fall back to
 * showing the link when it did not go out. A failed send never throws: the caller keeps its
 * already-committed row and only tells the admin the email did not leave. Links are put in the
 * message bodies and never logged.
 */
export interface MailService {
  /** True when SMTP_HOST and MAIL_FROM are configured, so sending is attempted at all. */
  readonly enabled: boolean;
  sendInvitation(mail: InvitationMail): Promise<SendOutcome>;
  sendPasswordReset(mail: PasswordResetMail): Promise<SendOutcome>;
  sendNotification(mail: NotificationMail): Promise<SendOutcome>;
  sendEmailChange(mail: EmailChangeMail): Promise<SendOutcome>;
  sendEmailChanged(mail: EmailChangedMail): Promise<SendOutcome>;
  /** The Settings "Send test email" check: a short message to the chosen address. */
  sendTest(mail: { to: string }): Promise<SendOutcome>;
}

/** Where the app's name comes from: the branding, once the app is built; Powerscape until then. */
let appNameSource: () => Promise<string> = async () => DEFAULT_APP_NAME;

/**
 * Makes every email name the app through `source` (the custom branding), read at each send so a
 * rename reaches the next email. Returns the function that puts the default back.
 */
export function setMailAppName(source: () => Promise<string>): () => void {
  appNameSource = source;
  return () => {
    if (appNameSource === source) appNameSource = async () => DEFAULT_APP_NAME;
  };
}

/** The app's name for one message; the default if the branding can't be read. */
async function currentAppName(): Promise<string> {
  try {
    return (await appNameSource()) || DEFAULT_APP_NAME;
  } catch {
    return DEFAULT_APP_NAME;
  }
}

/** The one HTML wrapper both mails share: plain enough for every client, no tracking of any kind. */
function htmlBody(paragraphs: string[], action: { label: string; url: string }): string {
  const url = escapeHtml(action.url);
  return `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:16px;line-height:1.5">
${paragraphs.map((p) => `<p>${p}</p>`).join("\n")}
<p><a href="${url}" style="display:inline-block;padding:10px 16px;background:#6366f1;color:#fff;text-decoration:none;border-radius:8px">${action.label}</a></p>
<p style="font-size:12px">Or copy this link into your browser:<br><span style="font-family:monospace;word-break:break-all">${url}</span></p>
<p style="font-size:12px;color:#666">If you didn't ask for this, you can ignore this message.</p>
</div>`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The expiry date as it reads in a sentence, e.g. "19 November 2026" (UTC, month names spelled). */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function expiresOn(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function invitationBodies(mail: InvitationMail, appName: string): { subject: string; text: string; html: string } {
  const who = mail.invitedBy ? `${escapeHtml(mail.invitedBy)} has invited you` : `You've been invited`;
  const subject = `${appName} — you're invited`;
  const access = mail.workspaces.length
    ? `You'll join ${mail.workspaces.map(escapeHtml).join(", ")}.`
    : `Your account will be the <strong>Global Admin</strong>.`;
  const text = [
    mail.invitedBy ? `${mail.invitedBy} has invited you to ${appName}.` : `You've been invited to ${appName}.`,
    mail.workspaces.length ? `You'll join ${mail.workspaces.join(", ")}.` : `Your account will be the Global Admin.`,
    `Accept the invitation: ${mail.inviteUrl}`,
    `The link expires on ${expiresOn(mail.expiresAt)}.`,
    "If you weren't expecting this, you can ignore it.",
  ].join("\n\n");
  const html = htmlBody(
    [
      `${who} to <strong>${escapeHtml(appName)}</strong>.`,
      access,
      `The link expires on ${expiresOn(mail.expiresAt)}.`,
    ],
    { label: "Accept the invitation", url: mail.inviteUrl },
  );
  return { subject, text, html };
}

function resetBodies(mail: PasswordResetMail, appName: string): { subject: string; text: string; html: string } {
  const subject = `${appName} — reset your password`;
  const text = [
    `Someone has asked to reset the ${appName} password for ${mail.to}.`,
    `Choose a new password: ${mail.resetUrl}`,
    "The link works once and expires in one hour.",
    "If you didn't ask for a password reset, you can ignore this message.",
  ].join("\n\n");
  const html = htmlBody(
    [
      `Someone has asked to reset the <strong>${escapeHtml(appName)}</strong> password for ${escapeHtml(mail.to)}.`,
      "The link works once and expires in one hour.",
    ],
    { label: "Choose a new password", url: mail.resetUrl },
  );
  return { subject, text, html };
}

function emailChangeBodies(mail: EmailChangeMail, appName: string): { subject: string; text: string; html: string } {
  const subject = `${appName} — confirm your new email address`;
  const text = [
    `Someone asked to change the email address of the ${appName} account ${mail.currentEmail} to ${mail.to}.`,
    `Confirm the new address (sign in to ${appName} first, as the same user): ${mail.confirmUrl}`,
    "The link works once and expires in 24 hours. Until you use it, the account keeps its current address.",
    "If you didn't ask for this, you can ignore this message.",
  ].join("\n\n");
  const html = htmlBody(
    [
      `Someone asked to change the email address of the <strong>${escapeHtml(appName)}</strong> account ${escapeHtml(mail.currentEmail)} to ${escapeHtml(mail.to)}.`,
      "Sign in as the same user, then open the link. It works once and expires in 24 hours. Until you use it, the account keeps its current address.",
    ],
    { label: "Confirm the new address", url: mail.confirmUrl },
  );
  return { subject, text, html };
}

function emailChangedBodies(mail: EmailChangedMail, appName: string): { subject: string; text: string; html: string } {
  const subject = `${appName} — your email address was changed`;
  const text = [
    `The email address of your ${appName} account was changed from ${mail.to} to ${mail.newEmail}.`,
    "This address no longer receives mail for the account. If this wasn't you, contact your workspace admin.",
  ].join("\n\n");
  const html = `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:16px;line-height:1.5">
<p>The email address of your <strong>${escapeHtml(appName)}</strong> account was changed from ${escapeHtml(mail.to)} to ${escapeHtml(mail.newEmail)}.</p>
<p>This address no longer receives mail for the account. If this wasn't you, contact your workspace admin.</p>
</div>`;
  return { subject, text, html };
}

function notificationBodies(mail: NotificationMail, appName: string): { subject: string; text: string; html: string } {
  const footer = `You get this because email is on for this notification. Change what is emailed in your Profile: ${mail.settingsUrl}`;
  const text = [mail.detail, mail.url ? `Open in ${appName}: ${mail.url}` : null, footer].filter(Boolean).join("\n\n");
  const settings = escapeHtml(mail.settingsUrl);
  const html = `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:16px;line-height:1.5">
<p><strong>${escapeHtml(mail.title)}</strong></p>
${mail.detail ? `<p>${escapeHtml(mail.detail)}</p>\n` : ""}${
    mail.url
      ? `<p><a href="${escapeHtml(mail.url)}" style="display:inline-block;padding:10px 16px;background:#6366f1;color:#fff;text-decoration:none;border-radius:8px">Open in ${escapeHtml(appName)}</a></p>\n`
      : ""
  }<p style="font-size:12px;color:#666">You get this because email is on for this notification. <a href="${settings}">Change what is emailed in your Profile</a>.</p>
</div>`;
  return { subject: mail.title, text, html };
}

function testBodies(appName: string): { subject: string; text: string; html: string } {
  const subject = `${appName} — test email`;
  const text = `This is a test email from ${appName}. If it reached you, the workspace's mail setup works.`;
  const html = `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:16px;line-height:1.5">
<p>This is a test email from <strong>${escapeHtml(appName)}</strong>.</p>
<p>If it reached you, the workspace's mail setup works.</p>
</div>`;
  return { subject, text, html };
}

/** One OAuth SMTP attempt with the sign-in to use; nodemailer opens a connection per message. */
export type OAuthSmtpSend = (mail: OutgoingMail, auth: { user: string; accessToken: string }) => Promise<void>;

/** The nodemailer relay for one XOAUTH2 attempt: the token was fetched beforehand. */
function nodemailerOAuthSend(settings: MailSettings): OAuthSmtpSend {
  return async (mail, auth) => {
    const relay = createTransport({
      host: settings.smtp.host,
      port: settings.smtp.port,
      secure: settings.smtp.secure,
      auth: { type: "OAuth2", user: auth.user, accessToken: auth.accessToken },
    });
    await relay.sendMail({ from: settings.from, ...mail });
  };
}

/**
 * The nodemailer relay the server uses in every real deployment. Password mode is the original
 * behaviour unchanged; OAuth mode fetches an access token per send (cached by
 * `MailOAuthTokens`) and, when the server rejects one, renews it at once and tries once more.
 * `tokens` and `send` are test seams: a stub token source and a stub SMTP attempt.
 */
export function smtpTransport(settings: MailSettings, deps: { tokens?: MailOAuthTokens; send?: OAuthSmtpSend } = {}): MailTransport {
  if (settings.smtp.auth !== "oauth2") {
    const relay = createTransport({
      host: settings.smtp.host,
      port: settings.smtp.port,
      secure: settings.smtp.secure,
      ...(settings.smtp.user ? { auth: { user: settings.smtp.user, pass: settings.smtp.password ?? "" } } : {}),
    });
    return {
      send: (mail) =>
        relay
          .sendMail({ from: settings.from, ...mail })
          .then(() => undefined),
    };
  }
  const tokens = deps.tokens ?? new MailOAuthTokens(settings.smtp.oauth!);
  const send = deps.send ?? nodemailerOAuthSend(settings);
  const user = settings.smtp.user!;
  return {
    send: async (mail) => {
      const token = await tokens.accessToken();
      try {
        await send(mail, { user, accessToken: token });
      } catch (err) {
        if (!isAuthRejection(err)) throw err;
        await send(mail, { user, accessToken: await tokens.accessToken(true) });
      }
    },
  };
}

/** The shared body of both services: which transport (if any) sends, and how failures are reported. */
function mailServiceFrom(enabled: boolean, transport: MailTransport | null): MailService {
  const send = async (build: (appName: string) => { subject: string; text: string; html: string }, to: string): Promise<SendOutcome> => {
    if (!enabled || !transport) return { sent: false };
    try {
      await transport.send({ to, ...build(await currentAppName()) });
      return { sent: true };
    } catch (err) {
      // The failure message reaches the admin's screen; keep it short, and never the message
      // itself, so a link can't slip into a log or the UI through an error.
      const reason = err instanceof Error ? err.message : String(err);
      return { sent: false, error: reason.slice(0, 300) };
    }
  };
  return {
    enabled,
    sendInvitation: (mail) => send((name) => invitationBodies(mail, name), mail.to),
    sendPasswordReset: (mail) => send((name) => resetBodies(mail, name), mail.to),
    sendNotification: (mail) => send((name) => notificationBodies(mail, name), mail.to),
    sendEmailChange: (mail) => send((name) => emailChangeBodies(mail, name), mail.to),
    sendEmailChanged: (mail) => send((name) => emailChangedBodies(mail, name), mail.to),
    sendTest: (mail) => send(testBodies, mail.to),
  };
}

/** A service that never sends: mail is off, and every caller falls back to showing its link. */
export function disabledMailService(): MailService {
  return mailServiceFrom(false, null);
}

/**
 * The app's mail service, from its configuration. A `transport` overrides the SMTP relay — tests
 * pass a recording one — but an unconfigured instance is disabled whatever it is given, because
 * the flag on the service is what says whether links are emailed or copied.
 */
export function createMailService(config: Pick<Config, "mail">, transport?: MailTransport): MailService {
  if (!config.mail) return disabledMailService();
  return mailServiceFrom(true, transport ?? smtpTransport(config.mail));
}

/** A transport that keeps every message instead of sending it: what tests and development use. */
export interface RecordingMailTransport extends MailTransport {
  readonly sent: OutgoingMail[];
  /** Set to make every send fail, to exercise a send that does not go out. */
  failNext: boolean;
}

export function recordingTransport(): RecordingMailTransport {
  const sent: OutgoingMail[] = [];
  const transport: RecordingMailTransport = {
    sent,
    failNext: false,
    send: async (mail) => {
      if (transport.failNext) {
        transport.failNext = false;
        throw new Error("the mail server refused the message");
      }
      sent.push(mail);
    },
  };
  return transport;
}
