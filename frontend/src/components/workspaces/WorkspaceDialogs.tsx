import type { WorkspaceDTO, WorkspaceMemberDTO, WorkspaceRole } from "@powerscape/shared";
import { Trash2, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { useMe } from "../../queries/useAuth";
import { useProjects } from "../../queries/useProjects";
import {
  useAddWorkspaceMember,
  useCreateWorkspace,
  useRemoveWorkspaceMember,
  useUpdateWorkspaceMember,
  useUserDirectory,
  useWorkspaceMembers,
} from "../../queries/useWorkspaces";
import { useUiStore } from "../../stores/uiStore";
import { Badge, Button, ErrorText, Field, Modal } from "../shared/ui";
import { InviteForm } from "./InviteForm";

/**
 * "New workspace…" (the Global Admin): asks for a name, creates the workspace and hands it to
 * `onCreated`, which switches to it.
 */
export function NewWorkspaceDialog({
  open,
  onClose,
  onCreated,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (workspace: WorkspaceDTO) => void;
  returnFocus?: () => HTMLElement | null | undefined;
}) {
  const create = useCreateWorkspace();
  const [name, setName] = useState("");

  function close() {
    setName("");
    create.reset();
    onClose();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(name.trim(), {
      onSuccess: (workspace) => {
        close();
        onCreated(workspace);
      },
    });
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && close()}
      title="New workspace"
      description="A workspace has its own roadmap, shared backlog, tags, members and working calendar. You'll be its first admin."
      returnFocus={returnFocus}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name">
          <input className="input" required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ErrorText error={create.error} />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={create.isPending || !name.trim()}>
            Create workspace
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** What the signed-in user may do to one member row (see the workspace membership rules). */
export function memberPowers(
  me: { id: number; isGlobalAdmin: boolean },
  member: Pick<WorkspaceMemberDTO, "userId" | "role">,
): { promote: boolean; demote: boolean; remove: boolean } {
  // Nobody changes their own role or removes themselves here.
  if (member.userId === me.id) return { promote: false, demote: false, remove: false };
  if (member.role === "admin") return { promote: false, demote: me.isGlobalAdmin, remove: me.isGlobalAdmin };
  return { promote: true, demote: false, remove: true };
}

const ROLE_LABEL: Record<WorkspaceRole, string> = { member: "Member", admin: "Admin" };

/**
 * A member's workspace role: a Member/Admin picker when the signed-in user may change it, else a
 * badge. Admin is never above the person granting it (workspace admins and the Global Admin both
 * hold it), so the only limit is on taking it away: `canDemote`, the Global Admin's alone.
 */
function RoleSelect({
  name,
  role,
  canPromote,
  canDemote,
  disabled,
  onChange,
}: {
  name: string;
  role: WorkspaceRole;
  canPromote: boolean;
  canDemote: boolean;
  disabled?: boolean;
  onChange: (role: WorkspaceRole) => void;
}) {
  if (!(role === "member" ? canPromote : canDemote)) {
    return (
      <span title={role === "admin" && !canDemote ? "Only the Global Admin can take the admin role away" : undefined}>
        <Badge tone={role === "admin" ? "amber" : "zinc"}>{ROLE_LABEL[role]}</Badge>
      </span>
    );
  }
  return (
    <select
      aria-label={`Role of ${name}`}
      className="input h-8 w-auto py-0 pr-7 text-xs transition-colors"
      value={role}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as WorkspaceRole)}
    >
      <option value="member">{ROLE_LABEL.member}</option>
      <option value="admin">{ROLE_LABEL.admin}</option>
    </select>
  );
}

/**
 * "Manage members…": the workspace's members with their roles, an add field picking from existing
 * users (as member or admin), remove buttons, a role picker on each row the user may change (any
 * admin may make a member an admin; only the Global Admin takes it away), and an "Invite by email"
 * form into this workspace and its projects. Only the Global Admin and the workspace's admins open
 * it.
 */
export function ManageMembersDialog({
  workspace,
  open,
  onClose,
  returnFocus,
}: {
  workspace: WorkspaceDTO;
  open: boolean;
  onClose: () => void;
  returnFocus?: () => HTMLElement | null | undefined;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={`Members of ${workspace.name}`}
      description="Members see this workspace's roadmap and shared backlog. Admins also manage its members, every project in it and its tags."
      wide
      returnFocus={returnFocus}
    >
      {open && <MembersBody workspace={workspace} />}
    </Modal>
  );
}

function MembersBody({ workspace }: { workspace: WorkspaceDTO }) {
  const me = useMe();
  const isGlobalAdmin = me.systemRole === "global_admin";
  const { data: members, error, isLoading } = useWorkspaceMembers(workspace.id);
  const { data: directory = [] } = useUserDirectory(true);
  // The invite form offers this workspace's projects; the list endpoint reads the current workspace.
  const { data: projectList } = useProjects();
  const add = useAddWorkspaceMember(workspace.id);
  const update = useUpdateWorkspaceMember(workspace.id);
  const remove = useRemoveWorkspaceMember(workspace.id);
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [adding, setAdding] = useState<number | "">("");
  const [addingRole, setAddingRole] = useState<WorkspaceRole>("member");

  const memberIds = new Set((members ?? []).map((m) => m.userId));
  const candidates = directory.filter((u) => u.isActive && !memberIds.has(u.id)).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const projects = (projectList?.projects ?? [])
    .filter((p) => p.workspaceId === workspace.id && p.status !== "archived")
    .map((p) => ({ id: p.id, name: p.name, workspaceId: p.workspaceId }));
  const self = { id: me.id, isGlobalAdmin };

  return (
    <div className="space-y-5">
      <section aria-label="Members" className="space-y-2">
        {isLoading ? (
          <p className="text-zinc-400">Loading…</p>
        ) : error ? (
          <ErrorText error={error} />
        ) : (
          <ul className="max-h-72 divide-y divide-zinc-800 overflow-y-auto rounded-lg border border-zinc-800 px-3">
            {(members ?? []).map((m) => {
              const powers = memberPowers(self, m);
              return (
                <li key={m.userId} className="flex items-center justify-between gap-2 py-2" data-member-row={m.userId}>
                  <div className={`min-w-0 flex-1 ${m.isActive ? "" : "opacity-50"}`}>
                    <div className="flex items-center gap-1.5">
                      <span className="min-w-0 truncate font-medium" title={m.displayName}>
                        {m.displayName}
                      </span>
                      {m.userId === me.id && (
                        <span className="shrink-0">
                          <Badge tone="indigo">You</Badge>
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs text-zinc-500" title={m.email}>
                      {m.email}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {m.isGlobalAdmin && <Badge tone="indigo">Global Admin</Badge>}
                    <RoleSelect
                      name={m.displayName}
                      role={m.role}
                      canPromote={powers.promote}
                      canDemote={powers.demote}
                      disabled={update.isPending}
                      onChange={(role) => update.mutate({ userId: m.userId, role }, { onError })}
                    />
                    {powers.remove && (
                      <Button
                        variant="ghost"
                        aria-label={`Remove ${m.displayName} from ${workspace.name}`}
                        title="Remove from the workspace"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(m.userId, { onError })}
                      >
                        <Trash2 size={14} />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {!isGlobalAdmin && <p className="text-xs text-zinc-500">Only the Global Admin can take the admin role away or remove another admin.</p>}
      </section>

      <form
        className="flex gap-2"
        aria-label="Add a member"
        onSubmit={(e) => {
          e.preventDefault();
          if (adding === "") return;
          add.mutate({ userId: adding, role: addingRole }, { onSuccess: () => setAdding(""), onError });
        }}
      >
        <select aria-label="Add someone" className="input min-w-0 flex-1" value={adding} onChange={(e) => setAdding(e.target.value ? Number(e.target.value) : "")}>
          <option value="">{candidates.length === 0 ? "Everyone is already a member" : "Add someone…"}</option>
          {candidates.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName} ({u.email})
            </option>
          ))}
        </select>
        <select aria-label="Role of the person added" className="input w-auto" value={addingRole} onChange={(e) => setAddingRole(e.target.value as WorkspaceRole)}>
          <option value="member">{ROLE_LABEL.member}</option>
          <option value="admin">{ROLE_LABEL.admin}</option>
        </select>
        <Button type="submit" variant="primary" aria-label="Add member" disabled={adding === "" || add.isPending}>
          <UserPlus size={14} />
        </Button>
      </form>

      <section aria-label="Invite by email" className="space-y-2 border-t border-zinc-800 pt-4">
        <h3 className="font-semibold">Invite by email</h3>
        <InviteForm workspaces={[]} fixedWorkspace={{ id: workspace.id, name: workspace.name }} projects={projects} />
      </section>
    </div>
  );
}
