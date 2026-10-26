import type { FastifyInstance } from "fastify";
import { loginSchema, profileUpdateSchema, registerSchema, type InvitationLookupDTO } from "@powerscape/shared";
import type { Config } from "../config.js";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest, conflict, HttpError, notFound, unauthorized } from "../errors.js";
import { clearSessionCookie, requireUser, setSessionCookie } from "../middleware/auth.js";
import {
  createSession,
  deleteSession,
  findPendingInvitation,
  hashPassword,
  isCommonPassword,
  toUserDTO,
  verifyPassword,
  type UserRow,
} from "../services/authService.js";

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

export function authRoutes(app: FastifyInstance, { config, db }: { config: Config; db: DB }): void {
  const throttle = new LoginThrottle();

  app.post(
    "/api/auth/local/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { email, password } = loginSchema.parse(req.body);
      throttle.check(email);
      const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
      const ok = await verifyPassword(password, user?.password_hash ?? null, config.bcryptCost);
      if (!user || !ok || user.is_active !== 1) {
        throttle.fail(email);
        throw unauthorized("Invalid email or password");
      }
      throttle.succeed(email);
      setSessionCookie(reply, config, createSession(db, user.id));
      return toUserDTO(user);
    },
  );

  app.get<{ Params: { token: string } }>("/api/auth/invitations/:token", async (req): Promise<InvitationLookupDTO> => {
    const invitation = findPendingInvitation(db, req.params.token);
    if (!invitation) throw notFound("This invitation is invalid or has expired");
    return { email: invitation.email, systemRole: invitation.system_role };
  });

  app.post(
    "/api/auth/local/register",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const data = registerSchema.parse(req.body);
      if (isCommonPassword(data.password)) throw badRequest("That password is too common. Choose another.");
      const invitation = findPendingInvitation(db, data.token);
      if (!invitation) throw notFound("This invitation is invalid or has expired");
      const existing = db.prepare("SELECT 1 FROM users WHERE email = ?").pluck().get(invitation.email);
      if (existing) throw conflict("An account with this email already exists");

      const passwordHash = await hashPassword(data.password, config.bcryptCost);
      const user = db.transaction(() => {
        const result = db
          .prepare("INSERT INTO users (email, display_name, password_hash, system_role) VALUES (?, ?, ?, ?)")
          .run(invitation.email, data.displayName, passwordHash, invitation.system_role);
        db.prepare("UPDATE invitations SET accepted_at = ? WHERE id = ?").run(nowISO(), invitation.id);
        return db.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid) as UserRow;
      })();
      setSessionCookie(reply, config, createSession(db, user.id));
      reply.code(201);
      return toUserDTO(user);
    },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.sessionToken) deleteSession(db, req.sessionToken);
    clearSessionCookie(reply);
    reply.code(204);
  });

  app.get("/api/auth/me", async (req) => toUserDTO(requireUser(req)));

  app.patch("/api/auth/me", async (req) => {
    const user = requireUser(req);
    const data = profileUpdateSchema.parse(req.body);
    if (data.displayName !== undefined) {
      db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(data.displayName, user.id);
    }
    if (data.themePreference !== undefined) {
      db.prepare("UPDATE users SET theme_preference = ? WHERE id = ?").run(data.themePreference, user.id);
    }
    return toUserDTO(db.prepare("SELECT * FROM users WHERE id = ?").get(user.id) as UserRow);
  });
}
