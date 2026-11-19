import { single, transaction, type Tx } from "../db/postgres.js";
import { forbidden } from "../errors.js";
import type { AuditRow } from "../services/auditService.js";
import type { TaskRow } from "../services/phaseService.js";
import { callHash, describeGroups, groupByOwner, issueConfirmation, othersTasks, useConfirmation, type AffectedTask } from "./approval.js";
import { addPhaseMessage, dateRuleMessage, projectsWithDateChanges, requireDatePermission } from "./dateRules.js";
import { AddPhaseForbidden, RescheduleForbidden } from "../services/accessService.js";
import { ToolResult, type ToolContext } from "./registry.js";

/**
 * Runs one MCP write call with the MCP-only rules on top of the app's own:
 *
 * - The call runs, through the same service as the app, inside one transaction. Its audit rows
 *   show exactly what it changed.
 * - Project and phase dates: if it changed any, the key's user must be the owner or an admin of
 *   `dateProjects` (default: the projects whose dates changed), or everything rolls back with a 403.
 * - Other users' tasks: for calls that work on tasks (`tasks` given), every task it names or changed
 *   that another user owns needs a matching confirmation token. Without one the call rolls back
 *   and an approval summary with a fresh token is returned instead.
 *
 * Because the check runs on the real change in the same transaction, an approved call applies
 * exactly what was summarised: if the tasks or their owners differ by then, the hash differs and
 * nothing is applied.
 */
export interface GuardedCall<T> {
  ctx: ToolContext;
  tool: string;
  /** The parsed arguments (with `confirmation` when given). */
  input: Record<string, unknown> & { confirmation?: string | undefined };
  /**
   * For calls that work on tasks: the ids of the tasks the call names (the task, a parent, the
   * other end of a link). Their owners are read before the call runs. Tasks the call changes on
   * top of these (sub-tasks, mirrored sub-tasks) are found in its audit rows.
   */
  tasks?: (tx: Tx) => Promise<readonly number[]>;
  /** Projects whose owner or admins may make this call's date changes; default: the projects whose dates it changes. */
  dateProjects?: (tx: Tx) => Promise<readonly number[]>;
  /** What the call would change, in a sentence, for the approval summary. */
  change: string;
  run: (tx: Tx) => Promise<T>;
}

class ApprovalNeeded extends Error {
  constructor(
    readonly affected: AffectedTask[],
    readonly hash: string,
    readonly refusedToken: string | null,
  ) {
    super("approval needed");
  }
}

async function declaredTasks(tx: Tx, ids: readonly number[]): Promise<Pick<TaskRow, "id" | "owner_id" | "title">[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  return tx<Pick<TaskRow, "id" | "owner_id" | "title">[]>`SELECT id, owner_id, title FROM tasks WHERE id = ANY(${unique}::int[])`;
}

export async function guarded<T>(call: GuardedCall<T>): Promise<T | ToolResult> {
  const { ctx, tool, input } = call;
  try {
    return await transaction(ctx.db, async (tx) => {
      // Audit rows past this id are the ones this call writes (the snapshot hides others' work).
      const { mark } = await single(tx<{ mark: number }[]>`SELECT COALESCE(MAX(id), 0) AS mark FROM audit_log`);
      const declared = call.tasks ? await declaredTasks(tx, await call.tasks(tx)) : [];
      const value = await call.run(tx);
      const rows = await tx<AuditRow[]>`SELECT * FROM audit_log WHERE id > ${mark} ORDER BY id`;

      const dated = await projectsWithDateChanges(tx, rows);
      if (dated.length > 0) await requireDatePermission(tx, ctx.user, call.dateProjects ? await call.dateProjects(tx) : dated);

      if (!call.tasks) return value;
      const affected = othersTasks(ctx.user.id, declared, rows);
      if (affected.length === 0) return value;
      const hash = callHash(tool, input, affected);
      if (input.confirmation === undefined) throw new ApprovalNeeded(affected, hash, null);
      const refused = await useConfirmation(tx, ctx.key.id, input.confirmation, hash);
      if (refused !== null) throw new ApprovalNeeded(affected, hash, refused);
      return value;
    });
  } catch (err) {
    if (err instanceof RescheduleForbidden) throw forbidden(await dateRuleMessage(ctx.db, err.projectId));
    if (err instanceof AddPhaseForbidden) throw forbidden(await addPhaseMessage(ctx.db, err.projectId));
    if (!(err instanceof ApprovalNeeded)) throw err;
    return approvalResult(call, err);
  }
}

async function approvalResult(call: GuardedCall<unknown>, need: ApprovalNeeded): Promise<ToolResult> {
  const { ctx, tool } = call;
  const byOwner = await groupByOwner(ctx.db, need.affected);
  const { token, expiresAt } = await issueConfirmation(ctx.db, ctx.key.id, tool, need.hash);
  const total = need.affected.length;
  const text = [
    ...(need.refusedToken ? [`${need.refusedToken} Nothing was changed; a new summary and token follow.`] : []),
    `Not applied yet: this would change ${describeGroups(byOwner)}. Change: ${call.change}`,
    `Changing another user's tasks needs the user's approval as a separate step. Show this summary to the user and wait for their reply.`,
    `Only if they approve it, call ${tool} again with exactly the same arguments plus "confirmation": "${token}" (valid once, for 10 minutes).`,
    `An approval given before the user saw this summary (such as "no need to ask") does not count.`,
  ].join("\n");
  return new ToolResult(
    {
      approvalRequired: true,
      applied: false,
      ...(need.refusedToken ? { confirmationRefused: need.refusedToken } : {}),
      summary: { totalTasks: total, byOwner, change: call.change },
      confirmation: token,
      expiresAt,
    },
    { text },
  );
}
