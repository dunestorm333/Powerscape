import type { FastifyInstance } from "fastify";
import {
  createApiKeySchema,
  loginSchema,
  applyNotificationEdit,
  emailChangeConfirmSchema,
  emailChangeRequestSchema,
  passwordChangeSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  profileUpdateSchema,
  registerSchema,
  type ApiKeyCreatedDTO,
  type ApiKeyDTO,
  type EmailChangePendingDTO,
  type InvitationLookupDTO,
  type MeDTO,
} from "@powerscape/shared";
import type { Config } from "../config.js";
import { json, nowISO, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, HttpError, notFound, unauthorized } from "../errors.js";
import { clearSessionCookie, requireUser, setSessionCookie } from "../middleware/auth.js";
import { ensureDefaultWorkspace } from "../services/workspaceService.js";
import {
  applyInvitationGrants,
  consumePasswordReset,
  createPasswordReset,
  createSession,
  deleteSession,
  findPendingInvitation,
  hashPassword,
  hashToken,
  isCommonPassword,
  loadInvitationGrants,
  verifyPassword,
  type UserRow,
} from "../services/authService.js";
import { createApiKey, listApiKeys, revokeApiKey } from "../services/apiKeyService.js";
import {
  cancelEmailChange,
  confirmEmailChange,
  createEmailChange,
  renewEmailChange,
} from "../services/emailChangeService.js";
import { buildMe } from "../services/meService.js";
import type { MailService } from "../services/mailService.js";
import type { ResetMailThrottle } from "../services/resetThrottle.js";

const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_BASE_MS = 60_000;
const LOCKOUT_MAX_MS = 60 * 60_000;

/** Per-account backoff after repeated failures. Keyed by email whether or not it exists. */
class LoginThrottle {
  private failures = new Map<string, { count: number; lockedUntil: number }>();

  check(email: string): void {
    const entry = this.failures.get(email);
    if (entry && entry.lockedUntil > Date.now()) {
      throw new HttpError(429, "Too many failed attempts. Try again in a few minutes.");
    }
  }

  fail(email: string): void {
    const entry = this.failures.get(email) ?? { count: 0, lockedUntil: 0 };
    entry.count++;
    if (entry.count >= LOCKOUT_THRESHOLD) {
      entry.lockedUntil = Date.now() + Math.min(LOCKOUT_BASE_MS * 2 ** (entry.count - LOCKOUT_THRESHOLD), LOCKOUT_MAX_MS);
    }
    this.failures.set(email, entry);
  }

  succeed(email: string): void {
    this.failures.delete(email);
  }
}

const RESET_RATE_LIMIT = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };

/** The answer to a reset request, whichever address was named and whether or not it exists. */
const RESET_ANSWER = { message: "If that address has an account, we've sent a link." };

export function authRoutes(
  app: FastifyInstance,
  { config, db, mail, resetThrottle }: { config: Config; db: DB; mail: MailService; resetThrottle: ResetMailThrottle },
): void {
  const throttle = new LoginThrottle();

  app.post(
    "/api/auth/local/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { email, password } = loginSchema.parse(req.body);
      throttle.check(email);
      const [user] = await db<UserRow[]>`SELECT * FROM users WHERE email = ${email}`;
      const ok = await verifyPassword(password, user?.password_hash ?? null, config.bcryptCost);
      if (!user || !ok || !user.is_active) {
        throttle.fail(email);
        throw unauthorized("Invalid email or password");
      }
      throttle.succeed(email);
      setSessionCookie(reply, config, await createSession(db, user.id));
      return buildMe(db, user, mail.enabled);
    },
  );

  app.get<{ Params: { token: string } }>("/api/auth/invitations/:token", async (req): Promise<InvitationLookupDTO> => {
    const invitation = await findPendingInvitation(db, req.params.token);
    if (!invitation) throw notFound("This invitation is invalid or has expired");
    const grants = await loadInvitationGrants(db, invitation.id);
    return {
      email: invitation.email,
      workspaces: grants.workspaces.map((g) => ({ workspaceName: g.workspaceName, role: g.role })),
      projects: grants.projects.map((g) => ({ projectName: g.projectName, role: g.role })),
    };
  });

  app.post(
    "/api/auth/local/register",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const data = registerSchema.parse(req.body);
      if (isCommonPassword(data.password)) throw badRequest("That password is too common. Choose another.");
      const invitation = await findPendingInvitation(db, data.token);
      if (!invitation) throw notFound("This invitation is invalid or has expired");
      const [existing] = await db`SELECT 1 FROM users WHERE email = ${invitation.email}`;
      if (existing) throw conflict("An account with this email already exists");

      const passwordHash = await hashPassword(data.password, config.bcryptCost);
      const user = await transaction(db, async (tx) => {
        // Accepting is conditional, so two sign-ups with the same link can't both succeed.
        const accepted = await tx`
          UPDATE invitations SET accepted_at = ${nowISO()} WHERE id = ${invitation.id} AND accepted_at IS NULL`;
        if (accepted.count === 0) throw notFound("This invitation is invalid or has expired");
        const [taken] = await tx`SELECT 1 FROM users WHERE email = ${invitation.email}`;
        if (taken) throw conflict("An account with this email already exists");
        const [created] = await tx<UserRow[]>`
          INSERT INTO users (email, display_name, password_hash, system_role)
          VALUES (${invitation.email}, ${data.displayName}, ${passwordHash}, ${invitation.system_role})
          RETURNING *`;
        await applyInvitationGrants(tx, invitation.id, created!.id);
        if (created!.system_role === "global_admin") {
          // The bootstrap account administers the first workspace and starts in it.
          const workspaceId = await ensureDefaultWorkspace(tx);
          await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${workspaceId}, ${created!.id}, 'admin')
            ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = 'admin'`;
          await tx`UPDATE users SET current_workspace_id = ${workspaceId} WHERE id = ${created!.id}`;
        }
        const [row] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${created!.id}`;
        return row!;
      });
      setSessionCookie(reply, config, await createSession(db, user.id));
      reply.code(201);
      return buildMe(db, user, mail.enabled);
    },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.sessionToken) await deleteSession(db, req.sessionToken);
    clearSessionCookie(reply);
    reply.code(204);
  });

  app.get("/api/auth/me", async (req) => buildMe(db, requireUser(req), mail.enabled));

  app.patch("/api/auth/me", async (req) => {
    const user = requireUser(req);
    const data = profileUpdateSchema.parse(req.body);
    if (data.displayName !== undefined) {
      await db`UPDATE users SET display_name = ${data.displayName} WHERE id = ${user.id}`;
    }
    if (data.themePreference !== undefined) {
      await db`UPDATE users SET theme_preference = ${data.themePreference} WHERE id = ${user.id}`;
    }
    if (data.accentColor !== undefined) {
      await db`UPDATE users SET accent_color = ${data.accentColor} WHERE id = ${user.id}`;
    }
    if (data.backgroundEnabled !== undefined) {
      await db`UPDATE users SET background_enabled = ${data.backgroundEnabled} WHERE id = ${user.id}`;
    }
    if (data.experimentalFeatures !== undefined) {
      await db`UPDATE users SET experimental_features = ${data.experimentalFeatures} WHERE id = ${user.id}`;
    }
    if (data.notificationSettings !== undefined) {
      // Only what the user changed is stored: a setting they never touched keeps following the template.
      const overrides = applyNotificationEdit(user.notification_settings, data.notificationSettings);
      await db`UPDATE users SET notification_settings = ${json(db, overrides)}::jsonb WHERE id = ${user.id}`;
    }
    if (data.resetNotificationSettings) {
      await db`UPDATE users SET notification_settings = '{}'::jsonb WHERE id = ${user.id}`;
    }
    const [row] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${user.id}`;
    return buildMe(db, row!, mail.enabled);
  });

  /**
   * "Forgot password?". The answer is always RESET_ANSWER, whether or not the
   * address has an account, and every path spends a password comparison, so the reply is neither
   * an oracle for which emails have accounts nor for how fast the mail server is. Accounts with
   * no password (SSO-only) are skipped the same invisible way. The per-address window
   * keeps the mails to one per few minutes whoever asks, and Fastify limits the endpoint per IP
   * as login is.
   */
  app.post("/api/auth/password-reset", RESET_RATE_LIMIT, async (req): Promise<typeof RESET_ANSWER> => {
    if (!mail.enabled) throw badRequest("This instance does not send emails, so passwords cannot be reset by link");
    const { email } = passwordResetRequestSchema.parse(req.body);
    const [user] = await db<UserRow[]>`SELECT * FROM users WHERE email = ${email}`;
    const live = user && user.is_active && user.password_hash !== null && resetThrottle.waitSeconds(email) === 0;
    // Spend the comparison whatever the answer — real, or against the dummy hash for an unknown
    // address (login does the same) — so a timer cannot tell an account from none.
    await verifyPassword(email, user?.password_hash ?? null, config.bcryptCost);
    if (live) {
      const token = await createPasswordReset(db, user!.id);
      // The window counts from the ask, not the delivery: a second request cannot slip a second
      // mail in while the first is still on its way.
      resetThrottle.markSent(email);
      // Never awaited: its time must not show in the response, and a failed send is nothing the
      // asker is allowed to learn. A lost link is re-asked after the window.
      void mail.sendPasswordReset({ to: user!.email, resetUrl: `${config.publicUrl}/reset/${token}` });
    }
    return RESET_ANSWER;
  });

  /** Redeeming a reset link: the new password, then every session of the user is gone. */
  app.post<{ Params: { token: string } }>("/api/auth/password-reset/:token", RESET_RATE_LIMIT, async (req, reply) => {
    const { password } = passwordResetConfirmSchema.parse(req.body);
    if (isCommonPassword(password)) throw badRequest("That password is too common. Choose another.");
    const userId = await consumePasswordReset(db, req.params.token);
    if (userId === null) throw notFound("This reset link is invalid or has expired");
    const passwordHash = await hashPassword(password, config.bcryptCost);
    await transaction(db, async (tx) => {
      await tx`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${userId}`;
      // "signs them in nowhere": old sessions must not outlive the password they were made with.
      await tx`DELETE FROM sessions WHERE user_id = ${userId}`;
    });
    reply.code(204);
  });

  /**
   * Changing one's own password from the Profile page (needs no mail). The current password is
   * verified first, and a wrong one feeds the same per-account lockout as a wrong login, so this
   * page is not a second door for guessing. Afterwards the user's other sessions are deleted and
   * this one is kept.
   */
  app.post("/api/auth/me/password", async (req, reply) => {
    const user = requireUser(req);
    if (!user.password_hash) throw badRequest("This account signs in without a password");
    throttle.check(user.email);
    const { currentPassword, newPassword } = passwordChangeSchema.parse(req.body);
    if (!(await verifyPassword(currentPassword, user.password_hash, config.bcryptCost))) {
      throttle.fail(user.email);
      throw badRequest("Current password is incorrect");
    }
    if (newPassword === currentPassword) throw badRequest("The new password must be different from the current one");
    if (isCommonPassword(newPassword)) throw badRequest("That password is too common. Choose another.");
    const passwordHash = await hashPassword(newPassword, config.bcryptCost);
    const currentSession = req.sessionToken ? hashToken(req.sessionToken) : "";
    await transaction(db, async (tx) => {
      await tx`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${user.id}`;
      await tx`DELETE FROM sessions WHERE user_id = ${user.id} AND id <> ${currentSession}`;
    });
    throttle.succeed(user.email);
    reply.code(204);
  });

  // ---- Changing one's own email address ----
  // The account keeps its address until the emailed link is used (see emailChangeService).

  const EMAIL_RATE_LIMIT = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };

  /** Emails the confirmation link to the pending address; a send that fails withdraws the request. */
  async function sendConfirmation(user: UserRow, token: string, newEmail: string): Promise<void> {
    const outcome = await mail.sendEmailChange({ to: newEmail, currentEmail: user.email, confirmUrl: `${config.publicUrl}/confirm-email/${token}` });
    if (!outcome.sent) {
      await cancelEmailChange(db, user.id);
      throw new HttpError(502, "The confirmation email could not be sent. Check the address and try again.");
    }
  }

  const requireMail = () => {
    if (!mail.enabled) throw badRequest("Mail is not configured on this instance, so a new address cannot be verified");
  };

  /** Asks to change the address: password-gated (accounts without a password are not asked), answers the pending change. */
  app.post("/api/auth/me/email", EMAIL_RATE_LIMIT, async (req, reply): Promise<EmailChangePendingDTO> => {
    const user = requireUser(req);
    requireMail();
    const { newEmail, currentPassword } = emailChangeRequestSchema.parse(req.body);
    if (user.password_hash) {
      throttle.check(user.email);
      if (!currentPassword) throw badRequest("Enter your current password");
      if (!(await verifyPassword(currentPassword, user.password_hash, config.bcryptCost))) {
        throttle.fail(user.email);
        throw badRequest("Current password is incorrect");
      }
      throttle.succeed(user.email);
    }
    const { token, pending } = await createEmailChange(db, user, newEmail);
    await sendConfirmation(user, token, newEmail);
    reply.code(201);
    return pending;
  });

  /** Sends the pending change's link again; the earlier link stops working. */
  app.post("/api/auth/me/email/resend", EMAIL_RATE_LIMIT, async (req): Promise<EmailChangePendingDTO> => {
    const user = requireUser(req);
    requireMail();
    const renewed = await renewEmailChange(db, user);
    if (!renewed) throw notFound("There is no pending email change");
    await sendConfirmation(user, renewed.token, renewed.pending.newEmail);
    return renewed.pending;
  });

  /** Cancels the pending change; its link stops working. */
  app.delete("/api/auth/me/email", async (req, reply) => {
    await cancelEmailChange(db, requireUser(req).id);
    reply.code(204);
  });

  /**
   * Opening the emailed link, signed in as the user it was sent for: swaps the address (400
   * `invalid_link` for an unknown, used, expired, cancelled or replaced link, 403 `wrong_user`,
   * 409 `email_in_use`), ends the user's other sessions, tells the old address, and answers the
   * updated account.
   */
  app.post("/api/auth/me/email/confirm", EMAIL_RATE_LIMIT, async (req): Promise<MeDTO> => {
    const user = requireUser(req);
    const { token } = emailChangeConfirmSchema.parse(req.body);
    const { oldEmail, newEmail } = await confirmEmailChange(db, user, token, req.sessionToken ? hashToken(req.sessionToken) : "");
    // A failed notice is nothing the user needs to act on: the address has changed either way.
    void mail.sendEmailChanged({ to: oldEmail, newEmail });
    const [row] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${user.id}`;
    return buildMe(db, row!, mail.enabled);
  });

  // ---- Personal API keys ----
  // Managed only from a signed-in browser session: `requireUser` reads the session cookie, and a
  // request presenting a key is refused before it gets here (`registerAuth`).

  app.get("/api/auth/me/api-keys", async (req): Promise<ApiKeyDTO[]> => listApiKeys(db, requireUser(req).id));

  app.post("/api/auth/me/api-keys", async (req, reply): Promise<ApiKeyCreatedDTO> => {
    const user = requireUser(req);
    const created = await createApiKey(db, user, createApiKeySchema.parse(req.body ?? {}));
    reply.code(201);
    return { ...created, mcpUrl: `${config.publicUrl}/mcp` };
  });

  app.delete<{ Params: { id: string } }>("/api/auth/me/api-keys/:id", async (req, reply) => {
    const user = requireUser(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound("API key not found");
    await revokeApiKey(db, user.id, id);
    reply.code(204);
  });
}
