import type { ProjectDetailDTO, SubscriberRole, TaskDTO } from "@powerscape/shared";
import { BadgeCheck, Bell, Eye, Mail, Trash2, UserPlus, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { errorMessage } from "../../api/client";
import {
  projectSubscriberCandidates,
  SUBSCRIBER_ROLE_LABEL,
  SUBSCRIBER_ROLES,
  taskSubscriberCandidates,
  taskSubscriberRows,
  type PersonOption,
  type TaskSubscriberSource,
} from "../../lib/subscribers";
import { useProjectSubscribers } from "../../queries/usePhases";
import {
  useRemoveSubscriber,
  useRemoveTaskSubscriber,
  useSetSubscriber,
  useSetTaskSubscriber,
  useSubscriberUndo,
  useTaskSubscribers,
} from "../../queries/useSubscribers";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText } from "../shared/ui";

/*
 * Subscribers (§2.5): people who are accountable or need visibility. Project subscribers are
 * managed by project admins and get read access; tasks inherit them, and editors can override
 * per task (add someone, change their role, or exclude an inherited one).
 */

const ROLE_STYLE: Record<SubscriberRole, { icon: LucideIcon; className: string }> = {
  approver: { icon: BadgeCheck, className: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30" },
  reviewer: { icon: Eye, className: "bg-sky-500/15 text-sky-300 ring-sky-500/30" },
  notify: { icon: Bell, className: "bg-amber-500/15 text-amber-300 ring-amber-500/30" },
  cc: { icon: Mail, className: "bg-zinc-500/15 text-zinc-300 ring-zinc-500/30" },
};

export function RoleBadge({ role }: { role: SubscriberRole }) {
  const { icon: Icon, className } = ROLE_STYLE[role];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${className}`}>
      <Icon size={11} aria-hidden />
      {SUBSCRIBER_ROLE_LABEL[role]}
    </span>
  );
}

function RoleSelect({
  value,
  onChange,
  label,
  disabled,
}: {
  value: SubscriberRole;
  onChange: (role: SubscriberRole) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={label}
      className="input w-auto py-1 text-xs"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as SubscriberRole)}
    >
      {SUBSCRIBER_ROLES.map((r) => (
        <option key={r} value={r}>
          {SUBSCRIBER_ROLE_LABEL[r]}
        </option>
      ))}
    </select>
  );
}

/** Toast with Undo for a subscriber change that recorded a batch. */
function useSubscriberToast(projectId: number) {
  const toast = useUiStore((s) => s.toast);
  const undo = useSubscriberUndo(projectId);
  return {
    done: (message: string, batchId: string | null) =>
      toast({
        message,
        action: batchId
          ? {
              label: "Undo",
              onClick: () => undo.mutate(batchId, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) }),
            }
          : undefined,
      }),
    fail: (err: unknown) => toast({ message: errorMessage(err), tone: "error" }),
  };
}

function AddPersonForm({
  candidates,
  onAdd,
  busy,
  label,
}: {
  candidates: PersonOption[];
  onAdd: (userId: number, role: SubscriberRole) => void;
  busy: boolean;
  label: string;
}) {
  const [userId, setUserId] = useState<number | "">("");
  const [role, setRole] = useState<SubscriberRole>("notify");
  if (candidates.length === 0) return null;
  function add() {
    if (userId === "") return;
    onAdd(userId, role);
    setUserId("");
  }
  // Not a <form>: the task sheet that holds this is one already, and a nested form submits the
  // page instead of calling the handler.
  return (
    <div className="flex flex-wrap gap-2">
      <select
        aria-label={label}
        className="input min-w-0 flex-1 basis-40"
        value={userId}
        onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : "")}
      >
        <option value="">{label}…</option>
        {candidates.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select aria-label="Subscriber role" className="input w-28" value={role} onChange={(e) => setRole(e.target.value as SubscriberRole)}>
        {SUBSCRIBER_ROLES.map((r) => (
          <option key={r} value={r}>
            {SUBSCRIBER_ROLE_LABEL[r]}
          </option>
        ))}
      </select>
      <Button type="button" variant="primary" disabled={userId === "" || busy} onClick={add}>
        <UserPlus size={14} /> Add
      </Button>
    </div>
  );
}

/** The inspector's Subscribers section: project subscribers with roles; editable by project admins. */
export function ProjectSubscribersCard({ detail }: { detail: ProjectDetailDTO }) {
  const { project } = detail;
  const isAdmin = project.myRole === "admin" && project.status !== "archived";
  const { data: subscribers = [], error, isLoading } = useProjectSubscribers(project.id);
  const { data: users = [] } = useUsers();
  const set = useSetSubscriber(project.id);
  const remove = useRemoveSubscriber(project.id);
  const { done, fail } = useSubscriberToast(project.id);
  const candidates = projectSubscriberCandidates(users, subscribers, project.ownerId);
  const sorted = [...subscribers].sort((a, b) => a.displayName.localeCompare(b.displayName));

  return (
    <section className="card space-y-4" aria-labelledby="subscribers-heading">
      <div>
        <h2 id="subscribers-heading" className="font-semibold">
          Subscribers
        </h2>
        <p className="text-xs text-zinc-500">
          They can see the project and hear when it starts, completes or is delayed, but can't edit it.
          {!isAdmin && " Only project admins can change them."}
        </p>
      </div>
      {isLoading ? (
        <p className="text-zinc-500">Loading…</p>
      ) : sorted.length === 0 ? (
        <p className="text-zinc-500">No subscribers yet.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {sorted.map((s) => (
            <li key={s.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="truncate font-medium">{s.displayName}</div>
                <div className="truncate text-xs text-zinc-500">{s.email}</div>
              </div>
              {isAdmin ? (
                <div className="flex shrink-0 items-center gap-1">
                  <RoleSelect
                    label={`Subscriber role for ${s.displayName}`}
                    value={s.role}
                    onChange={(role) =>
                      set.mutate(
                        { userId: s.userId, role },
                        { onSuccess: (r) => done(`${s.displayName} is now ${SUBSCRIBER_ROLE_LABEL[role]}`, r.batchId), onError: fail },
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    aria-label={`Remove ${s.displayName} as a subscriber`}
                    onClick={() =>
                      remove.mutate(s.userId, {
                        onSuccess: (r) => done(`Removed ${s.displayName} as a subscriber`, r.batchId),
                        onError: fail,
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ) : (
                <RoleBadge role={s.role} />
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorText error={error} />
      {isAdmin && (
        <div className="border-t border-zinc-800 pt-4">
          <AddPersonForm
            label="Add a subscriber"
            candidates={candidates}
            busy={set.isPending}
            onAdd={(userId, role) =>
              set.mutate(
                { userId, role },
                { onSuccess: (r) => done(`Added ${r.subscriber.displayName} as ${SUBSCRIBER_ROLE_LABEL[role]}`, r.batchId), onError: fail },
              )
            }
          />
          {candidates.length === 0 && <p className="text-xs text-zinc-500">Everyone who could be a subscriber already is one.</p>}
        </div>
      )}
    </section>
  );
}

const SOURCE_LABEL: Record<TaskSubscriberSource, string> = {
  inherited: "Inherited",
  task: "Task-level",
  excluded: "Excluded here",
};

/**
 * A task's effective subscribers (§4.1 resolution), each marked inherited from the project or
 * set on this task, plus inherited ones excluded from it. Editors change roles, exclude, include
 * again and add people; others read.
 */
export function TaskSubscribers({
  task,
  canEdit,
  people,
  projectOwnerId,
}: {
  task: TaskDTO;
  canEdit: boolean;
  /** Who can be added: project members and subscribers. */
  people: PersonOption[];
  projectOwnerId: number;
}) {
  const { data, error, isLoading } = useTaskSubscribers(task.id);
  const { data: projectSubscribers = [] } = useProjectSubscribers(task.projectId);
  const set = useSetTaskSubscriber(task.id);
  const remove = useRemoveTaskSubscriber(task.id);
  const { done, fail } = useSubscriberToast(task.projectId);
  const rows = data ? taskSubscriberRows(data.effective, data.overrides, projectSubscribers) : [];
  const candidates = taskSubscriberCandidates(people, rows, projectOwnerId);
  const busy = set.isPending || remove.isPending;

  const setRole = (userId: number, name: string, role: SubscriberRole) =>
    set.mutate(
      { userId, isExcluded: false, role },
      { onSuccess: (r) => done(`${name} is ${SUBSCRIBER_ROLE_LABEL[role]} on this task`, r.batchId), onError: fail },
    );

  return (
    <section aria-labelledby={`task-${task.id}-subscribers`} className="space-y-3">
      <div>
        <h3 id={`task-${task.id}-subscribers`} className="text-sm font-semibold">
          Subscribers
        </h3>
        <p className="text-xs text-zinc-500">Inherited from the project unless changed for this task.</p>
      </div>
      {isLoading ? (
        <p className="text-zinc-500">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-zinc-500">No subscribers on this task.</p>
      ) : (
        <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
          {rows.map((r) => (
            <li key={r.userId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className={`truncate font-medium ${r.source === "excluded" ? "text-zinc-500 line-through" : ""}`}>{r.name}</span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    r.source === "task" ? "bg-indigo-500/15 text-indigo-300" : "bg-zinc-800 text-zinc-400"
                  }`}
                  title={
                    r.source === "task" && r.projectRole
                      ? `Overrides the project role (${SUBSCRIBER_ROLE_LABEL[r.projectRole]})`
                      : r.source === "excluded"
                        ? "A project subscriber left out of this task"
                        : undefined
                  }
                >
                  {SOURCE_LABEL[r.source]}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {canEdit && r.source !== "excluded" ? (
                  <RoleSelect label={`Role for ${r.name} on this task`} value={r.role} disabled={busy} onChange={(role) => setRole(r.userId, r.name, role)} />
                ) : (
                  r.source !== "excluded" && <RoleBadge role={r.role} />
                )}
                {canEdit && r.source === "inherited" && (
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-xs"
                    disabled={busy}
                    onClick={() =>
                      set.mutate(
                        { userId: r.userId, isExcluded: true },
                        { onSuccess: (res) => done(`Excluded ${r.name} from this task`, res.batchId), onError: fail },
                      )
                    }
                  >
                    Exclude
                  </Button>
                )}
                {canEdit && r.source !== "inherited" && (
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-xs"
                    disabled={busy}
                    onClick={() =>
                      remove.mutate(r.userId, {
                        onSuccess: (res) =>
                          done(
                            r.source === "excluded"
                              ? `${r.name} is back on this task`
                              : r.projectRole
                                ? `${r.name} is back to the project role`
                                : `Removed ${r.name} from this task`,
                            res.batchId,
                          ),
                        onError: fail,
                      })
                    }
                  >
                    {r.source === "excluded" ? "Include" : r.projectRole ? "Use project role" : "Remove"}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <ErrorText error={error} />
      {canEdit && (
        <AddPersonForm
          label="Add a subscriber to this task"
          candidates={candidates}
          busy={busy}
          onAdd={(userId, role) => setRole(userId, people.find((p) => p.id === userId)?.name ?? "They", role)}
        />
      )}
    </section>
  );
}
