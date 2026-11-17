import type { FastifyInstance } from "fastify";
import { mailTestSchema, type MailTestResultDTO } from "@powerscape/shared";
import { badRequest } from "../errors.js";
import { requireAdmin } from "../middleware/auth.js";
import type { MailService } from "../services/mailService.js";

/**
 * The mail setup check: a system admin sends a short test email to a chosen address
 * (their own by default), so a new sign-in setup (password or OAuth) can be checked without inviting anyone.
 * A failed send is reported, not thrown — the answer says whether the message left and why not.
 */
export function mailRoutes(app: FastifyInstance, { mail }: { mail: MailService }): void {
  app.post("/api/mail/test", async (req): Promise<MailTestResultDTO> => {
    const admin = requireAdmin(req);
    if (!mail.enabled) throw badRequest("Mail is not configured on this instance");
    const { to = admin.email } = mailTestSchema.parse(req.body ?? {});
    const outcome = await mail.sendTest({ to });
    return { sent: outcome.sent, to, ...(outcome.error ? { error: outcome.error } : {}) };
  });
}