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
  /** Images the HTML shows by `cid:` (the logo), carried in the message rather than fetched. */
  attachments?: InlineImage[];
}

/** An image sent inside the message and referenced from the HTML as `cid:<cid>`. */
export interface InlineImage {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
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

/** A logo for the top of every email: the image file's bytes and type. */
export interface MailLogo {
  content: Buffer;
  contentType: string;
}

/** What emails take from the custom branding: the app's name and, when there is one, its logo. */
export interface MailBranding {
  appName: string;
  logo: MailLogo | null;
}

const DEFAULT_BRANDING: MailBranding = { appName: DEFAULT_APP_NAME, logo: null };

/** Where the branding comes from: the custom branding, once the app is built; the defaults until then. */
let brandingSource: () => Promise<MailBranding> = async () => DEFAULT_BRANDING;

/**
 * Makes every email name the app and show its logo through `source` (the custom branding), read
 * at each send so a rename or a new logo reaches the next email. Returns the function that puts
 * the defaults back.
 */
export function setMailBranding(source: () => Promise<MailBranding>): () => void {
  brandingSource = source;
  return () => {
    if (brandingSource === source) brandingSource = async () => DEFAULT_BRANDING;
  };
}

/** The branding for one message; the defaults if it can't be read, so a send never fails on it. */
async function currentBranding(): Promise<MailBranding> {
  try {
    const branding = await brandingSource();
    return { appName: branding.appName || DEFAULT_APP_NAME, logo: branding.logo };
  } catch {
    return DEFAULT_BRANDING;
  }
}

/** The `cid:` the logo is attached under, and the file name a client shows if it lists it. */
const LOGO_CID = "app-logo";
const LOGO_FILENAME: Record<string, string> = { "image/png": "logo.png", "image/jpeg": "logo.jpg", "image/gif": "logo.gif", "image/webp": "logo.webp" };

/**
 * What one email says, before the shared layout. Strings marked HTML are already escaped by the
 * builder; the rest are plain text and escaped by `renderHtml`.
 */
interface EmailContent {
  /** Plain: the inbox preview line, hidden in the message itself. */
  preheader: string;
  /** Plain: the message's heading. */
  heading: string;
  /** HTML: the body paragraphs. */
  paragraphs: string[];
  /** Plain label/value pairs, shown in a panel under the body (who, where, when). */
  details?: { label: string; value: string }[];
  /** The one call to action, a button followed by the link to copy. */
  action?: { label: string; url: string };
  /** HTML: small print under a rule at the bottom of the card. */
  note?: string;
  /** HTML: a line under the card, after "Sent by <app>". */
  footer?: string;
}

/** One built message, before the logo is attached. */
interface BuiltMail {
  subject: string;
  text: string;
  content: EmailContent;
}

/*
 * The look of every email. Email clients ignore stylesheets, flexbox and most of modern CSS, and
 * Outlook for Windows renders with Word, so the layout is nested tables with inline styles, and
 * the button is a link inside a coloured table cell (it stays a solid button where padding on a
 * link is dropped). Light colours are fixed: clients that recolour for dark mode do so on their own.
 */
const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif`;
const COLOR = {
  page: "#f3f4f6",
  card: "#ffffff",
  border: "#e5e7eb",
  heading: "#111827",
  body: "#374151",
  muted: "#6b7280",
  panel: "#f9fafb",
  accent: "#4f46e5",
} as const;

function renderHtml(content: EmailContent, appName: string, hasLogo: boolean): string {
  const name = escapeHtml(appName);
  const h1 = (margin: string) =>
    `<h1 style="margin:${margin};font-size:22px;line-height:30px;font-weight:700;color:${COLOR.heading};letter-spacing:-0.01em">${escapeHtml(content.heading)}</h1>`;
  // With a logo, it sits to the left of the heading on one row; without one, the app's name
  // stands above the heading as a wordmark.
  const header = hasLogo
    ? `<tr><td style="padding:28px 32px 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding:0 14px 0 0"><img src="cid:${LOGO_CID}" alt="${name}" height="40" style="display:block;height:40px;width:auto;max-width:160px;border:0;outline:none;text-decoration:none"></td>
<td valign="middle">${h1("0")}</td>
</tr></table>
</td></tr>
<tr><td style="padding:20px 32px 0">`
    : `<tr><td style="padding:28px 32px 4px"><span style="font-size:18px;line-height:24px;font-weight:700;color:${COLOR.heading};letter-spacing:-0.01em">${name}</span></td></tr>
<tr><td style="padding:20px 32px 0">
${h1("0 0 16px")}`;
  const paragraphs = content.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:${COLOR.body}">${p}</p>`)
    .join("\n");
  const details = content.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px;background:${COLOR.panel};border:1px solid ${COLOR.border};border-radius:8px">
<tr><td style="padding:14px 18px">
${content.details
  .map(
    (d) =>
      `<p style="margin:0 0 2px;font-size:12px;line-height:18px;color:${COLOR.muted};text-transform:uppercase;letter-spacing:0.04em">${escapeHtml(d.label)}</p>
<p style="margin:0 0 10px;font-size:15px;line-height:22px;color:${COLOR.heading};word-break:break-word">${escapeHtml(d.value)}</p>`,
  )
  .join("\n")}
</td></tr>
</table>`
    : "";
  const action = content.action
    ? (() => {
        const url = escapeHtml(content.action.url);
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px">
<tr><td bgcolor="${COLOR.accent}" style="border-radius:8px;background:${COLOR.accent}">
<a href="${url}" target="_blank" style="display:inline-block;padding:12px 24px;font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(content.action.label)}</a>
</td></tr>
</table>
<p style="margin:0 0 4px;font-size:13px;line-height:20px;color:${COLOR.muted}">Or copy this link into your browser:</p>
<p style="margin:0 0 24px;font-size:13px;line-height:20px;word-break:break-all"><a href="${url}" target="_blank" style="color:${COLOR.accent};text-decoration:underline">${url}</a></p>`;
      })()
    : "";
  const note = content.note
    ? `<tr><td style="padding:0 32px"><div style="border-top:1px solid ${COLOR.border};height:1px;line-height:1px;font-size:1px">&nbsp;</div></td></tr>
<tr><td style="padding:16px 32px 28px;font-size:13px;line-height:20px;color:${COLOR.muted}">${content.note}</td></tr>`
    : `<tr><td style="padding:0 0 8px;font-size:1px;line-height:1px">&nbsp;</td></tr>`;
  const footer = [`Sent by ${name}.`, content.footer].filter(Boolean).join(" ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeHtml(content.heading)}</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.page};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.page}" style="background:${COLOR.page}">
<tr><td align="center" style="padding:32px 16px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:${COLOR.card};border:1px solid ${COLOR.border};border-radius:12px;font-family:${FONT}">
${header}
${paragraphs}
${details}
${action}
</td></tr>
${note}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td align="center" style="padding:20px 24px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${COLOR.muted}">${footer}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * The finished message: the layout around the content and, with a logo, the image attached
 * inline, so it shows without the client fetching anything (and without PUBLIC_URL having to be
 * reachable from the reader's inbox).
 */
function finish(mail: BuiltMail, appName: string, logo: MailLogo | null): Omit<OutgoingMail, "to"> {
  const filename = logo ? LOGO_FILENAME[logo.contentType] : undefined;
  const html = renderHtml(mail.content, appName, Boolean(filename));
  if (!logo || !filename) return { subject: mail.subject, text: mail.text, html };
  return {
    subject: mail.subject,
    text: mail.text,
    html,
    attachments: [{ filename, content: logo.content, contentType: logo.contentType, cid: LOGO_CID }],
  };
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

const IGNORE_NOTE = "If you didn't ask for this, you can safely ignore this email.";

function invitationBodies(mail: InvitationMail, appName: string): BuiltMail {
  const subject = `${appName} — you're invited`;
  const text = [
    mail.invitedBy ? `${mail.invitedBy} has invited you to ${appName}.` : `You've been invited to ${appName}.`,
    mail.workspaces.length ? `You'll join ${mail.workspaces.join(", ")}.` : `Your account will be the Global Admin.`,
    `Accept the invitation: ${mail.inviteUrl}`,
    `The link expires on ${expiresOn(mail.expiresAt)}.`,
    "If you weren't expecting this, you can ignore it.",
  ].join("\n\n");
  const name = `<strong>${escapeHtml(appName)}</strong>`;
  return {
    subject,
    text,
    content: {
      preheader: mail.invitedBy ? `${mail.invitedBy} has invited you to ${appName}.` : `You've been invited to ${appName}.`,
      heading: `You're invited to ${appName}`,
      paragraphs: [
        mail.invitedBy ? `${escapeHtml(mail.invitedBy)} has invited you to join ${name}.` : `You've been invited to join ${name}.`,
        mail.workspaces.length
          ? "Accept the invitation to create your account and get started."
          : `Your account will be the <strong>Global Admin</strong>. Accept the invitation to create it.`,
      ],
      details: [
        ...(mail.workspaces.length ? [{ label: mail.workspaces.length === 1 ? "Workspace" : "Workspaces", value: mail.workspaces.join(", ") }] : []),
        { label: "Link expires", value: expiresOn(mail.expiresAt) },
      ],
      action: { label: "Accept the invitation", url: mail.inviteUrl },
      note: "If you weren't expecting this invitation, you can safely ignore this email.",
    },
  };
}

function resetBodies(mail: PasswordResetMail, appName: string): BuiltMail {
  const subject = `${appName} — reset your password`;
  const text = [
    `Someone has asked to reset the ${appName} password for ${mail.to}.`,
    `Choose a new password: ${mail.resetUrl}`,
    "The link works once and expires in one hour.",
    "If you didn't ask for a password reset, you can ignore this message.",
  ].join("\n\n");
  return {
    subject,
    text,
    content: {
      preheader: `Choose a new ${appName} password. The link expires in one hour.`,
      heading: "Reset your password",
      paragraphs: [
        `Someone has asked to reset the <strong>${escapeHtml(appName)}</strong> password for ${escapeHtml(mail.to)}.`,
        "The link works once and expires in one hour.",
      ],
      action: { label: "Choose a new password", url: mail.resetUrl },
      note: "If you didn't ask for a password reset, you can safely ignore this email. Your password stays as it is.",
    },
  };
}

function emailChangeBodies(mail: EmailChangeMail, appName: string): BuiltMail {
  const subject = `${appName} — confirm your new email address`;
  const text = [
    `Someone asked to change the email address of the ${appName} account ${mail.currentEmail} to ${mail.to}.`,
    `Confirm the new address (sign in to ${appName} first, as the same user): ${mail.confirmUrl}`,
    "The link works once and expires in 24 hours. Until you use it, the account keeps its current address.",
    "If you didn't ask for this, you can ignore this message.",
  ].join("\n\n");
  return {
    subject,
    text,
    content: {
      preheader: `Confirm ${mail.to} as the email address of your ${appName} account.`,
      heading: "Confirm your new email address",
      paragraphs: [
        `Someone asked to change the email address of a <strong>${escapeHtml(appName)}</strong> account.`,
        "Sign in as the same user, then open the link. It works once and expires in 24 hours. Until you use it, the account keeps its current address.",
      ],
      details: [
        { label: "Current address", value: mail.currentEmail },
        { label: "New address", value: mail.to },
      ],
      action: { label: "Confirm the new address", url: mail.confirmUrl },
      note: IGNORE_NOTE,
    },
  };
}

function emailChangedBodies(mail: EmailChangedMail, appName: string): BuiltMail {
  const subject = `${appName} — your email address was changed`;
  const text = [
    `The email address of your ${appName} account was changed from ${mail.to} to ${mail.newEmail}.`,
    "This address no longer receives mail for the account. If this wasn't you, contact your workspace admin.",
  ].join("\n\n");
  return {
    subject,
    text,
    content: {
      preheader: `Your ${appName} account now uses ${mail.newEmail}.`,
      heading: "Your email address was changed",
      paragraphs: [
        `The email address of your <strong>${escapeHtml(appName)}</strong> account was changed. This address no longer receives mail for the account.`,
      ],
      details: [
        { label: "Previous address", value: mail.to },
        { label: "New address", value: mail.newEmail },
      ],
      note: "If this wasn't you, contact your workspace admin straight away.",
    },
  };
}

function notificationBodies(mail: NotificationMail, appName: string): BuiltMail {
  const footer = `You get this because email is on for this notification. Change what is emailed in your Profile: ${mail.settingsUrl}`;
  const text = [mail.detail, mail.url ? `Open in ${appName}: ${mail.url}` : null, footer].filter(Boolean).join("\n\n");
  return {
    subject: mail.title,
    text,
    content: {
      preheader: mail.detail ?? mail.title,
      heading: mail.title,
      paragraphs: mail.detail ? [escapeHtml(mail.detail)] : [],
      action: mail.url ? { label: `Open in ${appName}`, url: mail.url } : undefined,
      footer: `You get this because email is on for this notification. <a href="${escapeHtml(mail.settingsUrl)}" target="_blank" style="color:${COLOR.muted};text-decoration:underline">Change what is emailed in your Profile</a>.`,
    },
  };
}

function testBodies(appName: string): BuiltMail {
  const subject = `${appName} — test email`;
  const text = `This is a test email from ${appName}. If it reached you, the workspace's mail setup works.`;
  return {
    subject,
    text,
    content: {
      preheader: `${appName} can send email.`,
      heading: "Your mail setup works",
      paragraphs: [`This is a test email from <strong>${escapeHtml(appName)}</strong>. If it reached you, the workspace's mail setup works.`],
    },
  };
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
  const send = async (build: (appName: string) => BuiltMail, to: string): Promise<SendOutcome> => {
    if (!enabled || !transport) return { sent: false };
    try {
      const { appName, logo } = await currentBranding();
      await transport.send({ to, ...finish(build(appName), appName, logo) });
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
