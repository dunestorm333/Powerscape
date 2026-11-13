import type { FastifyInstance } from "fastify";
import {
  createApiKeySchema,
  loginSchema,
  passwordChangeSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  profileUpdateSchema,
  registerSchema,
  resolveNotificationSettings,
  type ApiKeyCreatedDTO,
  type ApiKeyDTO,
  type InvitationLookupDTO,
} from "@powerscape/shared";
import type { Config } from "../config.js";
import { json, nowISO, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, HttpError, notFound, unauthorized } from "../errors.js";
import { clearSessionCookie, requireUser, setSessionCookie } from "../middleware/auth.js";
import {
  consumePasswordReset,
  createPasswordReset,
  createSession,
  deleteSession,
  findPendingInvitation,
  hashPassword,
  hashToken,
  isCommonPassword,
  toMeDTO,
  verifyPassword,
  type UserRow,
} from "../services/authService.js";
import { createApiKey, listApiKeys, revokeApiKey } from "../services/apiKeyService.js";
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
      return toMeDTO(user, mail.enabled);
    },
  );

  app.get<{ Params: { token: string } }>("/api/auth/invitations/:token", async (req): Promise<InvitationLookupDTO> => {
    const invitation = await findPendingInvitation(db, req.params.token);
    if (!invitation) throw notFound("This invitation is invalid or has expired");
    return { email: invitation.email, systemRole: invitation.system_role };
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
        return created!;
      });
      setSessionCookie(reply, config, await createSession(db, user.id));
      reply.code(201);
      return toMeDTO(user, mail.enabled);
    },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.sessionToken) await deleteSession(db, req.sessionToken);
    clearSessionCookie(reply);
    reply.code(204);
  });

  app.get("/api/auth/me", async (req) => toMeDTO(requireUser(req), mail.enabled));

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
    if (data.notificationSettings !== undefined) {
      const merged = { ...resolveNotificationSettings(user.notification_settings), ...data.notificationSettings };
      await db`UPDATE users SET notification_settings = ${json(db, merged)}::jsonb WHERE id = ${user.id}`;
    }
    if (data.emailNotifications !== undefined) {
      await db`UPDATE users SET email_notifications = ${data.emailNotifications} WHERE id = ${user.id}`;
    }
    const [row] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${user.id}`;
    return toMeDTO(row!, mail.enabled);
  });

  /**
   * "Forgot password?" (§Phase 6.10). The answer is always RESET_ANSWER, whether or not the
   * address has an account, and every path spends a password comparison, so the reply is neither
   * an oracle for which emails have accounts nor for how fast the mail server is. Accounts with
   * no password (SSO-only, Phase 8) are skipped the same invisible way. The per-address window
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

  // ---- Personal API keys (Phase 6.16) ----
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
