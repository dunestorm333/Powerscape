import { Link, useNavigate } from "@tanstack/react-router";
import { SYSTEM_ROLE_LABELS, wouldCreateCycle } from "@powerscape/shared";
import type { DependencyType, ChainBlocksStartDetails, ProjectDetailDTO, ProjectDTO, ProjectRole, ProjectStatus, SystemRole } from "@powerscape/shared";
import { Archive, Crown, Link2, MailPlus, Trash2, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiError, errorMessage } from "../../api/client";
import { useMoveProject } from "../../hooks/useMoveProject";
import { scheduleRowsOf } from "../../lib/phaseSchedule";
import { canReschedule, RESCHEDULE_NOTE } from "../../lib/reschedule";
import { isLinked } from "../../lib/projectChain";
import { usePhaseList } from "../../queries/usePhases";
import {
  useAddDependency,
  useAddMember,
  useArchiveProject,
  useProjects,
  useRemoveDependency,
  useUndo,
  useUpdateProject,
} from "../../queries/useProjects";
import { useCreateInvitation, useUsers } from "../../queries/useTeam";
import { useIsWorkspaceAdmin, useWorkspaceMembers } from "../../queries/useWorkspaces";
import { InviteOutcomeNotice, inviteOutcome, type InviteOutcome } from "../workspaces/InviteForm";
import { useUiStore } from "../../stores/uiStore";
import { ProjectActivity } from "../shared/ActivitySection";
import { Badge, Button, ConfirmDialog, ErrorText, Field, STATUS_LABEL } from "../shared/ui";
import { ProjectTagPicker } from "../tags/ProjectTagPicker";
import { useMemberRemoval } from "./RemoveMemberDialog";
import { ProjectDatesField } from "./ScheduleCalendar";
import { ProjectSubscribersCard } from "./Subscribers";

const DEPENDENCY_LABEL: Record<DependencyType, string> = {
  FS: "Finish → start",
  SS: "Start → start",
  FF: "Finish → finish",
};

/** The project's working sections, shown inside the focus panel. */
export function ProjectSections({ detail }: { detail: ProjectDetailDTO }) {
  const { project } = detail;
  const canEdit = project.myRole !== "viewer" && project.status !== "archived";
  const isAdmin = project.myRole === "admin";

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[1fr_340px] lg:grid-rows-[auto_1fr]">
        <div className="space-y-6">
          <DetailsCard project={project} canEdit={canEdit} isAdmin={isAdmin} />
          <DependenciesCard detail={detail} canEdit={canEdit} />
        </div>
        <div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <ScheduleCard project={project} canReschedule={canReschedule(project)} />
          <MembersCard detail={detail} isAdmin={isAdmin && project.status !== "archived"} />
          <ProjectSubscribersCard detail={detail} />
        </div>
        {/* The project's history, open by default here: under Dependencies in the main
            column, beside Members and Subscribers on wide screens, and last when stacked. */}
        <div className="min-w-0 lg:col-start-1">
          <ProjectActivity projectId={project.id} />
        </div>
      </div>
    </div>
  );
}

export function ArchiveButton({ project }: { project: ProjectDTO }) {
  const archive = useArchiveProject();
  const navigate = useNavigate();
  const toast = useUiStore((s) => s.toast);
  const [confirming, setConfirming] = useState(false);

  // mutateAsync, not mutate's callbacks: once the project is archived this button unmounts, which
  // would drop mutate's onSuccess and leave the user on the archived project with no feedback.
  function run() {
    archive
      .mutateAsync(project.id)
      .then(() => {
        toast({ message: `Archived ${project.name}.` });
        void navigate({ to: "/" });
      })
      .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
      .finally(() => setConfirming(false));
  }

  return (
    <>
      <Button onClick={() => setConfirming(true)}>
        <Archive size={14} /> Archive
      </Button>
      <ConfirmDialog
        open={confirming}
        title={`Archive ${project.name}?`}
        message="It will be hidden from the roadmap until it's restored."
        confirmLabel="Archive"
        busy={archive.isPending}
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

function DetailsCard({ project, canEdit, isAdmin }: { project: ProjectDTO; canEdit: boolean; isAdmin: boolean }) {
  const update = useUpdateProject(project.id);
  const { data: users = [] } = useUsers();
  const toast = useUiStore((s) => s.toast);
  const [form, setForm] = useState({
    name: project.name,
    description: project.description,
    status: project.status,
    ownerId: project.ownerId,
    isPinned: project.isPinned,
  });
  // Starting a project whose chain is out of order (see ChainBlocksStartDetails) needs those links broken first.
  const [blocking, setBlocking] = useState<ChainBlocksStartDetails["links"] | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const dirty =
    form.name !== project.name ||
    form.description !== project.description ||
    form.status !== project.status ||
    form.ownerId !== project.ownerId ||
    form.isPinned !== project.isPinned;

  function save(breakChains: boolean) {
    update.mutate(
      { ...form, ownerId: form.ownerId !== project.ownerId ? form.ownerId : undefined, ...(breakChains ? { breakChains } : {}) },
      {
        onSuccess: () => {
          const broken = breakChains ? blocking : null;
          setBlocking(null);
          toast({ message: broken?.length ? `Saved, and broke the chain to ${names(broken)}` : "Saved" });
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 409 && err.code === "CHAIN_BLOCKS_START") {
            setBlocking((err.details as ChainBlocksStartDetails | undefined)?.links ?? []);
          } else {
            setBlocking(null);
          }
        },
      },
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    save(false);
  }

  return (
    <form onSubmit={submit} className="card space-y-4">
      <h2 className="font-semibold">Details</h2>
      <fieldset disabled={!canEdit} className="space-y-4">
        <Field label="Name">
          <input className="input" required value={form.name} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field label="Description">
          <textarea className="input min-h-24" value={form.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Status">
            <select className="input" value={form.status} onChange={(e) => set("status", e.target.value as ProjectStatus)}>
              {(["planning", "active", "completed"] as const).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Owner" hint={isAdmin ? undefined : "Only project admins can change the owner"}>
            <select
              className="input"
              value={form.ownerId}
              disabled={!isAdmin}
              onChange={(e) => set("ownerId", Number(e.target.value))}
            >
              {users
                .filter((u) => u.isActive || u.id === project.ownerId)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
            </select>
          </Field>
        </div>
        <div>
          <span className="label">Project tags</span>
          <p className="mb-1 text-xs text-zinc-500">The primary tag (crown) sets the project's colour. Without tags the project is grey.</p>
          <ProjectTagPicker project={project} canEdit={isAdmin && project.status !== "archived"} />
        </div>
        <label className="flex items-center gap-2 text-zinc-300">
          <input type="checkbox" checked={form.isPinned} onChange={(e) => set("isPinned", e.target.checked)} />
          Pinned: auto-shift won't move this project
        </label>
      </fieldset>
      {/* A refusal to start shows as the dialog below, not as an error. */}
      {!blocking && <ErrorText error={update.error} />}
      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={!dirty || update.isPending}>
            {update.isPending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={blocking !== null}
        title="Break the chain?"
        message={chainMessage(project.name, form.status === "completed" ? "completed" : "started", blocking ?? [])}
        confirmLabel="Break chain and save"
        busy={update.isPending}
        onConfirm={() => save(true)}
        onCancel={() => setBlocking(null)}
      />
    </form>
  );
}

/** "A", "A and B", "A, B and C". */
function names(links: ChainBlocksStartDetails["links"]): string {
  const all = links.map((l) => l.name);
  return all.length <= 1 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}

/** Why the project can't be started yet, and that breaking the chain lets it. */
function chainMessage(name: string, verb: "started" | "completed", links: ChainBlocksStartDetails["links"]): string {
  const waitsOn = links.filter((l) => l.direction === "waitsOn");
  const waitedOnBy = links.filter((l) => l.direction === "waitedOnBy");
  const reasons = [
    ...(waitsOn.length ? [`${name} waits on ${names(waitsOn)}, which ${waitsOn.length === 1 ? "isn't" : "aren't"} completed yet.`] : []),
    ...(waitedOnBy.length
      ? [`${names(waitedOnBy)} ${waitedOnBy.length === 1 ? "waits" : "wait"} on ${name} but already ${waitedOnBy.length === 1 ? "starts" : "start"} before it ends, and can't be pushed back.`]
      : []),
  ];
  return `${reasons.join(" ") || "Its chain is out of order."} It can only be ${verb} once the chain is broken.`;
}

function ScheduleCard({ project, canReschedule }: { project: ProjectDTO; canReschedule: boolean }) {
  const move = useMoveProject();
  const [start, setStart] = useState(project.startDate);
  const [end, setEnd] = useState(project.predictedEndDate);
  const [synced, setSynced] = useState({ start: project.startDate, end: project.predictedEndDate });
  // Follow server-side changes (e.g. after an auto-shift or undo).
  if (synced.start !== project.startDate || synced.end !== project.predictedEndDate) {
    setSynced({ start: project.startDate, end: project.predictedEndDate });
    setStart(project.startDate);
    setEnd(project.predictedEndDate);
  }
  const dirty = start !== project.startDate || end !== project.predictedEndDate;

  const { data: phases } = usePhaseList(project.id);

  return (
    <form
      className="card space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void move.requestMove(project, start, end);
      }}
    >
      <div>
        <h2 className="font-semibold">Schedule</h2>
        <p className="text-xs text-zinc-500">
          {canReschedule ? "Changing dates shifts dependent projects. You'll see what moves before it happens." : `${RESCHEDULE_NOTE}.`}
        </p>
      </div>
      <fieldset disabled={!canReschedule}>
        <ProjectDatesField
          value={{ startDate: start, endDate: end }}
          onChange={(v) => {
            setStart(v.startDate);
            setEnd(v.endDate);
          }}
          rows={scheduleRowsOf(phases?.phases ?? [])}
          scrollTo={project.startDate}
        />
      </fieldset>
      {canReschedule && (
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={!dirty || end < start || move.busy}>
            {move.busy ? "Checking…" : "Reschedule"}
          </Button>
        </div>
      )}
      {move.dialog}
    </form>
  );
}

function DependenciesCard({ detail, canEdit }: { detail: ProjectDetailDTO; canEdit: boolean }) {
  const { project, dependencies } = detail;
  const { data: list } = useProjects();
  const add = useAddDependency(project.id);
  const remove = useRemoveDependency(project.id);
  const undo = useUndo();
  const toast = useUiStore((s) => s.toast);
  const projects = list?.projects ?? [];
  const nameOf = (id: number) => projects.find((p) => p.id === id)?.name ?? `Project #${id}`;
  const predecessors = dependencies.filter((d) => d.targetProjectId === project.id);
  const successors = dependencies.filter((d) => d.sourceProjectId === project.id);
  // A project can wait on several; the ones it already waits on, or that wait on it (a loop),
  // are listed disabled.
  const allLinks = list?.dependencies ?? dependencies;
  const candidates = projects.filter((p) => p.id !== project.id && p.myRole !== "viewer");
  const refusal = (p: (typeof projects)[number]) =>
    p.isPinned
      ? "dates are pinned"
      : isLinked(p.id, project.id, allLinks)
        ? "already linked"
        : wouldCreateCycle(allLinks, p.id, project.id)
          ? `already depends on ${project.name}`
          : null;

  const [form, setForm] = useState<{ predecessorId: number | ""; type: DependencyType; lagDays: number }>({
    predecessorId: "",
    type: "FS",
    lagDays: 0,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (form.predecessorId === "") return;
    add.mutate(
      { predecessorId: form.predecessorId, type: form.type, lagDays: form.lagDays },
      {
        onSuccess: (result) => {
          setForm({ predecessorId: "", type: "FS", lagDays: 0 });
          const shifted = result.changes.length;
          toast({
            message: shifted ? `Linked, and shifted ${shifted} project${shifted === 1 ? "" : "s"}` : "Linked",
            action: { label: "Undo", onClick: () => undo.mutate(result.batchId) },
          });
        },
      },
    );
  }

  const row = (d: (typeof dependencies)[number], otherId: number) => (
    <li key={d.id} className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <Link
          to="/projects/$projectId"
          params={{ projectId: String(otherId) }}
          className="block truncate font-medium hover:text-indigo-300"
        >
          {nameOf(otherId)}
        </Link>
        <span className="text-xs text-zinc-500">
          {DEPENDENCY_LABEL[d.type]}
          {d.lagDays !== 0 && ` · ${d.lagDays > 0 ? "+" : ""}${d.lagDays} working day${Math.abs(d.lagDays) === 1 ? "" : "s"}`}
        </span>
      </div>
      {canEdit && (
        <Button
          variant="ghost"
          aria-label={`Remove link with ${nameOf(otherId)}`}
          onClick={() =>
            remove.mutate(d.id, {
              onSuccess: ({ batchId }) =>
                toast({ message: "Link removed", action: { label: "Undo", onClick: () => undo.mutate(batchId) } }),
              onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
            })
          }
        >
          <Trash2 size={14} />
        </Button>
      )}
    </li>
  );

  return (
    <div className="card space-y-4">
      <h2 className="font-semibold">Dependencies</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="label">Depends on</h3>
          {predecessors.length ? (
            <ul className="divide-y divide-zinc-800">{predecessors.map((d) => row(d, d.sourceProjectId))}</ul>
          ) : (
            <p className="text-zinc-500">Nothing</p>
          )}
        </div>
        <div>
          <h3 className="label">Blocks</h3>
          {successors.length ? (
            <ul className="divide-y divide-zinc-800">{successors.map((d) => row(d, d.targetProjectId))}</ul>
          ) : (
            <p className="text-zinc-500">Nothing</p>
          )}
        </div>
      </div>
      {canEdit && project.isPinned && (
        <p className="border-t border-zinc-800 pt-4 text-zinc-500">
          This project's dates are pinned, so it can't depend on another project.
        </p>
      )}
      {canEdit && !project.isPinned && (
        <form onSubmit={submit} className="space-y-3 border-t border-zinc-800 pt-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_150px_90px]">
            <Field label="Add a project this depends on">
              <select
                className="input"
                value={form.predecessorId}
                onChange={(e) => setForm((f) => ({ ...f, predecessorId: e.target.value ? Number(e.target.value) : "" }))}
              >
                <option value="">Choose a project…</option>
                {candidates.map((p) => {
                  const reason = refusal(p);
                  return (
                    <option key={p.id} value={p.id} disabled={reason !== null}>
                      {reason === null ? p.name : `${p.name} (${reason})`}
                    </option>
                  );
                })}
              </select>
            </Field>
            <Field label="Type">
              <select
                className="input"
                value={form.type}
                onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as DependencyType }))}
              >
                {(Object.keys(DEPENDENCY_LABEL) as DependencyType[]).map((t) => (
                  <option key={t} value={t}>
                    {DEPENDENCY_LABEL[t]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Lag (days)">
              <input
                type="number"
                className="input"
                min={-365}
                max={365}
                value={form.lagDays}
                onChange={(e) => setForm((f) => ({ ...f, lagDays: Number(e.target.value) }))}
              />
            </Field>
          </div>
          <ErrorText error={add.error} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={form.predecessorId === "" || add.isPending}>
              <Link2 size={14} /> Add dependency
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * The Global Admin and the workspace's admins are admin on every project in it, so their role is
 * locked; anyone else (or a response without the fields) stays editable.
 */
function lockedAdminReason(person: { systemRole?: SystemRole; isWorkspaceAdmin?: boolean } | undefined): string | undefined {
  if (person?.systemRole === "global_admin") return `${SYSTEM_ROLE_LABELS.global_admin}s are always project admins`;
  if (person?.isWorkspaceAdmin) return "Workspace admins are always admins of the workspace's projects";
  return undefined;
}

export function MembersCard({ detail, isAdmin }: { detail: ProjectDetailDTO; isAdmin: boolean }) {
  const { project, members } = detail;
  const { data: users = [] } = useUsers();
  const add = useAddMember(project.id);
  const removal = useMemberRemoval(project.id, project.ownerId);
  const { data: phaseList } = usePhaseList(project.id);
  const transfer = useUpdateProject(project.id);
  const { data: workspaceMembers = [] } = useWorkspaceMembers(isAdmin ? project.workspaceId : null);
  const toast = useUiStore((s) => s.toast);
  const memberIds = new Set(members.map((m) => m.userId));
  const candidates = users.filter((u) => u.isActive && !memberIds.has(u.id));
  const [newMember, setNewMember] = useState<{ userId: number | ""; role: ProjectRole }>({ userId: "", role: "editor" });
  // The Global Admin and workspace admins are project admins everywhere, so the role can't be lowered for them.
  const picked = users.find((u) => u.id === newMember.userId);
  const pickedLock = lockedAdminReason(
    picked && { systemRole: picked.systemRole, isWorkspaceAdmin: workspaceMembers.some((w) => w.userId === picked.id && w.role === "admin") },
  );
  const pickedIsAdmin = pickedLock !== undefined;

  return (
    <div className="card space-y-4">
      <h2 className="font-semibold">Members</h2>
      <ul className="divide-y divide-zinc-800">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <div className="truncate font-medium">{m.displayName}</div>
              <div className="truncate text-xs text-zinc-500">{m.email}</div>
            </div>
            {isAdmin && m.userId !== project.ownerId ? (
              <div className="flex shrink-0 items-center gap-1">
                <select
                  aria-label={`Role for ${m.displayName}`}
                  title={lockedAdminReason(m)}
                  disabled={lockedAdminReason(m) !== undefined}
                  className="input w-auto py-1 text-xs"
                  value={m.role}
                  onChange={(e) =>
                    add.mutate(
                      { userId: m.userId, role: e.target.value as ProjectRole },
                      { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) },
                    )
                  }
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                  <option value="admin">Admin</option>
                </select>
                <Button
                  variant="ghost"
                  aria-label={`Make ${m.displayName} the owner`}
                  title="Make owner"
                  disabled={transfer.isPending}
                  onClick={() => {
                    if (!window.confirm(`Make ${m.displayName} the owner of ${project.name}? A project has one owner, so ${users.find((u) => u.id === project.ownerId)?.displayName ?? "the current owner"} stays on as an admin.`)) return;
                    transfer.mutate(
                      { ownerId: m.userId },
                      {
                        onSuccess: () => toast({ message: `${m.displayName} is now the owner` }),
                        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
                      },
                    );
                  }}
                >
                  <Crown size={14} />
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Remove ${m.displayName}`}
                  onClick={() =>
                    removal.ask({ userId: m.userId, name: m.displayName, tasks: (phaseList?.tasks ?? []).filter((t) => t.ownerId === m.userId).length })
                  }
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            ) : (
              <Badge tone={m.isOwner ? "amber" : "zinc"}>{m.isOwner ? "Owner" : m.role}</Badge>
            )}
          </li>
        ))}
      </ul>
      {isAdmin && candidates.length > 0 && (
        <form
          className="flex gap-2 border-t border-zinc-800 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newMember.userId === "") return;
            add.mutate(
              { userId: newMember.userId, role: pickedIsAdmin ? "admin" : newMember.role },
              { onSuccess: () => setNewMember({ userId: "", role: "editor" }) },
            );
          }}
        >
          <select
            aria-label="User"
            className="input min-w-0 flex-1"
            value={newMember.userId}
            onChange={(e) => setNewMember((m) => ({ ...m, userId: e.target.value ? Number(e.target.value) : "" }))}
          >
            <option value="">Add someone…</option>
            {candidates.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </select>
          <select
            aria-label="Role"
            className="input w-24"
            value={pickedIsAdmin ? "admin" : newMember.role}
            disabled={pickedIsAdmin}
            title={pickedLock}
            onChange={(e) => setNewMember((m) => ({ ...m, role: e.target.value as ProjectRole }))}
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
            <option value="admin">Admin</option>
          </select>
          <Button type="submit" variant="primary" aria-label="Add member" disabled={newMember.userId === "" || add.isPending}>
            <UserPlus size={14} />
          </Button>
        </form>
      )}
      <ErrorText error={add.error} />
      {isAdmin && <InviteByEmail projectId={project.id} workspaceId={project.workspaceId} />}
      {removal.dialog}
    </div>
  );
}

/**
 * Adding someone by email from the Members card. An address that has no account in this workspace
 * is offered an invitation into the workspace and this project with the picked role; an address
 * already with an account elsewhere is added straight away by the server. Only the Global Admin
 * and the workspace's admins can invite, so others are told to ask one.
 */
function InviteByEmail({ projectId, workspaceId }: { projectId: number; workspaceId: number | null }) {
  const { data: users = [] } = useUsers();
  const add = useAddMember(projectId);
  const invite = useCreateInvitation();
  const canInvite = useIsWorkspaceAdmin();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ProjectRole>("editor");
  const [offer, setOffer] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<InviteOutcome | null>(null);
  if (workspaceId === null) return null;

  function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    setOutcome(null);
    const known = users.find((u) => u.email.toLowerCase() === address.toLowerCase());
    if (known) {
      // Already in the workspace: no invitation needed.
      add.mutate({ userId: known.id, role }, { onSuccess: () => setEmail("") });
      setOffer(null);
    } else {
      setOffer(address);
    }
  }

  function sendInvite() {
    if (offer === null || workspaceId === null) return;
    const address = offer;
    invite.mutate(
      { email: address, workspaces: [{ workspaceId, role: "member" }], projects: [{ projectId, role }] },
      {
        onSuccess: (result) => {
          setOutcome(inviteOutcome(address, result));
          setOffer(null);
          setEmail("");
        },
      },
    );
  }

  return (
    <div className="space-y-2 border-t border-zinc-800 pt-4">
      <form className="flex gap-2" onSubmit={submit} aria-label="Add by email">
        <input
          type="email"
          aria-label="Add by email"
          placeholder="Add by email…"
          className="input min-w-0 flex-1"
          required
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setOffer(null);
          }}
        />
        <select aria-label="Role for the address" className="input w-24" value={role} onChange={(e) => setRole(e.target.value as ProjectRole)}>
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
          <option value="admin">Admin</option>
        </select>
        <Button type="submit" variant="primary" aria-label="Add the address" disabled={!email.trim() || add.isPending}>
          <UserPlus size={14} />
        </Button>
      </form>
      {offer !== null &&
        (canInvite ? (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 wrap-anywhere text-zinc-300">
              No one in this workspace has the address {offer}. Invite them to this project as {role}?
            </span>
            <span className="flex shrink-0 gap-2">
              <Button onClick={() => setOffer(null)}>Cancel</Button>
              <Button variant="primary" disabled={invite.isPending} onClick={sendInvite}>
                <MailPlus size={14} /> Invite
              </Button>
            </span>
          </div>
        ) : (
          <p role="status" className="text-sm wrap-anywhere text-zinc-400">
            No one in this workspace has the address {offer}.
          </p>
        ))}
      <ErrorText error={invite.error} />
      <InviteOutcomeNotice outcome={outcome} />
    </div>
  );
}
