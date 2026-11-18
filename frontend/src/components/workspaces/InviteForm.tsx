import type { InvitationCreateInput, InvitationCreateResultDTO, ProjectRole, WorkspaceRole } from "@powerscape/shared";
import { Check, Copy, MailPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { invitationSendView, type MailSendView } from "../../lib/mailForms";
import { useMailEnabled } from "../../queries/useAppConfig";
import { useCreateInvitation } from "../../queries/useTeam";
import { Button, ErrorText, Field } from "../shared/ui";

/** One read-only link with a Copy button: how a mail that could not be sent reaches its person. */
export function LinkCopyBox({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-indigo-900 bg-indigo-950/40 p-3">
      <p className="mb-2 text-indigo-200">{label}</p>
      <div className="flex gap-2">
        <input readOnly aria-label={label} className="input min-w-0 font-mono text-xs" value={url} onFocus={(e) => e.target.select()} />
        <Button
          className="shrink-0"
          onClick={() => {
            void navigator.clipboard.writeText(url).then(() => setCopied(true));
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

/** What happened to an invitation: added directly to an existing account, emailed, or a link to pass on. */
export type InviteOutcome = { kind: "applied"; email: string } | { kind: "created"; view: MailSendView; url: string };

export function inviteOutcome(email: string, result: InvitationCreateResultDTO): InviteOutcome {
  if ("appliedDirectly" in result) return { kind: "applied", email };
  return { kind: "created", view: invitationSendView(result), url: result.inviteUrl };
}

/** The message under an invite form once it went through. */
export function InviteOutcomeNotice({ outcome }: { outcome: InviteOutcome | null }) {
  if (!outcome) return null;
  if (outcome.kind === "applied")
    return (
      <p role="status" className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2 text-sm wrap-anywhere text-emerald-200">
        {outcome.email} already has an account, so they were added straight away.
      </p>
    );
  return outcome.view.kind === "sent" ? (
    <p role="status" className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2 text-sm wrap-anywhere text-emerald-200">
      {outcome.view.message}
    </p>
  ) : (
    <div className="space-y-2">
      <p className="text-sm wrap-anywhere text-amber-200">{outcome.view.message}</p>
      <LinkCopyBox label="Invitation link (shown once):" url={outcome.url} />
    </div>
  );
}

interface Choice {
  id: number;
  name: string;
}

interface ProjectChoice extends Choice {
  workspaceId: number | null;
}

/**
 * Invites someone by email into one or more workspaces, each with a role, and optionally into
 * projects in them with a project role. With `fixedWorkspace` (the "Manage members…" dialog) the
 * workspace is given and only its role is picked. Projects are offered only inside a chosen
 * workspace, as the server refuses any other.
 */
export function InviteForm({
  workspaces,
  fixedWorkspace,
  projects,
}: {
  /** The workspaces the inviter may invite into (ignored with `fixedWorkspace`). */
  workspaces: Choice[];
  fixedWorkspace?: Choice;
  /** Projects the invitation may also grant. */
  projects: ProjectChoice[];
}) {
  const create = useCreateInvitation();
  const mailEnabled = useMailEnabled();
  const [email, setEmail] = useState("");
  const [picked, setPicked] = useState<Map<number, WorkspaceRole>>(() => new Map(fixedWorkspace ? [[fixedWorkspace.id, "member"]] : []));
  const [projectGrants, setProjectGrants] = useState<Map<number, ProjectRole>>(new Map());
  const [outcome, setOutcome] = useState<InviteOutcome | null>(null);

  const offered = projects.filter((p) => p.workspaceId !== null && picked.has(p.workspaceId));
  const adminSomewhere = [...picked.values()].includes("admin");

  function setRole(workspaceId: number, role: WorkspaceRole | null) {
    setPicked((old) => {
      const next = new Map(old);
      if (role === null) next.delete(workspaceId);
      else next.set(workspaceId, role);
      return next;
    });
  }

  function setProject(projectId: number, role: ProjectRole | null) {
    setProjectGrants((old) => {
      const next = new Map(old);
      if (role === null) next.delete(projectId);
      else next.set(projectId, role);
      return next;
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    const body: InvitationCreateInput = {
      email: address,
      workspaces: [...picked].map(([workspaceId, role]) => ({ workspaceId, role })),
    };
    const grants = offered.filter((p) => projectGrants.has(p.id)).map((p) => ({ projectId: p.id, role: projectGrants.get(p.id)! }));
    if (grants.length > 0) body.projects = grants;
    create.mutate(body, {
      onSuccess: (result) => {
        setOutcome(inviteOutcome(address, result));
        setEmail("");
        setProjectGrants(new Map());
      },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Invite by email">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field label="Email">
            <input type="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        {fixedWorkspace && (
          <Field label="Workspace role">
            <select className="input w-auto" value={picked.get(fixedWorkspace.id) ?? "member"} onChange={(e) => setRole(fixedWorkspace.id, e.target.value as WorkspaceRole)}>
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          </Field>
        )}
        <Button type="submit" variant="primary" className="py-2" disabled={create.isPending || picked.size === 0 || !email.trim()}>
          <MailPlus size={14} /> {mailEnabled ? "Email invitation" : "Create invitation"}
        </Button>
      </div>

      {!fixedWorkspace && (
        <fieldset>
          <legend className="label">Workspaces</legend>
          {workspaces.length === 0 ? (
            <p className="text-xs text-zinc-500">There are no workspaces to invite into.</p>
          ) : (
            <ul className="max-h-48 divide-y divide-zinc-800 overflow-y-auto rounded-lg border border-zinc-800 px-2">
              {workspaces.map((w) => {
                const role = picked.get(w.id);
                return (
                  <li key={w.id} className="flex items-center justify-between gap-2 py-1.5">
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <input type="checkbox" checked={role !== undefined} onChange={(e) => setRole(w.id, e.target.checked ? "member" : null)} />
                      <span className="truncate" title={w.name}>
                        {w.name}
                      </span>
                    </label>
                    <select
                      aria-label={`Role in ${w.name}`}
                      className="input w-auto shrink-0 py-1 text-xs"
                      disabled={role === undefined}
                      value={role ?? "member"}
                      onChange={(e) => setRole(w.id, e.target.value as WorkspaceRole)}
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                    </select>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
      )}

      {offered.length > 0 && (
        <fieldset>
          <legend className="label">Projects (optional)</legend>
          {adminSomewhere && <p className="mb-1 text-xs text-zinc-500">A workspace admin is admin on every project in that workspace, whatever is picked here.</p>}
          <ul className="max-h-48 divide-y divide-zinc-800 overflow-y-auto rounded-lg border border-zinc-800 px-2">
            {offered.map((p) => {
              const role = projectGrants.get(p.id);
              return (
                <li key={p.id} className="flex items-center justify-between gap-2 py-1.5">
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input type="checkbox" checked={role !== undefined} onChange={(e) => setProject(p.id, e.target.checked ? "viewer" : null)} />
                    <span className="truncate" title={p.name}>
                      {p.name}
                    </span>
                  </label>
                  <select
                    aria-label={`Project role on ${p.name}`}
                    className="input w-auto shrink-0 py-1 text-xs"
                    disabled={role === undefined}
                    value={role ?? "viewer"}
                    onChange={(e) => setProject(p.id, e.target.value as ProjectRole)}
                  >
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                    <option value="admin">Admin</option>
                  </select>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}

      <ErrorText error={create.error} />
      <InviteOutcomeNotice outcome={outcome} />
    </form>
  );
}
