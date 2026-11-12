/**
 * What the Settings forms show after an invitation or a password-reset send (Phase 6.10).
 * "Sent" when the mail went out; otherwise the copy-link box, with the reason when the send
 * failed and plain instructions when this instance simply has no mail server.
 */
export type MailSendView = { kind: "sent"; message: string } | { kind: "copy"; message: string };

/** The invitation create/resend answer. */
export function invitationSendView(result: { invitation: { email: string }; emailSent: boolean; emailError?: string }): MailSendView {
  if (result.emailSent) return { kind: "sent", message: `Invitation sent to ${result.invitation.email}.` };
  const why = result.emailError ? `Couldn't send the email: ${result.emailError} ` : "Email is off on this instance. ";
  return { kind: "copy", message: `${why}Copy the link and send it to the person yourself.` };
}

/** The admin's "Send password reset" answer; a copy view always carries the link to pass on. */
export function passwordResetSendView(result: { emailSent: boolean; emailError?: string }, email: string): MailSendView {
  if (result.emailSent) return { kind: "sent", message: `Reset link sent to ${email}.` };
  const why = result.emailError ? `Couldn't send the email: ${result.emailError} ` : "Email is off on this instance. ";
  return { kind: "copy", message: `${why}Hand this link to the person so they can choose a new password.` };
}

/** Whether the login page should offer "Forgot password?" — not when nobody can mail a link. */
export function showForgotPassword(mailEnabled: boolean): boolean {
  return mailEnabled;
}
