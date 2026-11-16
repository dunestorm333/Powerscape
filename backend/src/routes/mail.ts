import type { FastifyInstance } from "fastify";
import type { MailTestResultDTO } from "@powerscape/shared";
import { badRequest } from "../errors.js";
import { requireAdmin } from "../middleware/auth.js";
import type { MailService } from "../services/mailService.js";

/**
 * The mail setup check (Phase 6.23): a system admin sends a short test email to their own
 * address, so a new sign-in setup (password or OAuth) can be checked without inviting anyone.
 * A failed send is reported, not thrown — the answer says whether the message left and why not.
 */
export function mailRoutes(app: FastifyInstance, { mail }: { mail: MailService }): void {
  app.post("/api/mail/test", async (req): Promise<MailTestResultDTO> => {
    const admin = requireAdmin(req);
    if (!mail.enabled) throw badRequest("Mail is not configured on this instance");
    const outcome = await mail.sendTest({ to: admin.email });
    return { sent: outcome.sent, ...(outcome.error ? { error: outcome.error } : {}) };
  });
}