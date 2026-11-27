import { DEFAULT_TEAM_BOARD_COLOR, SYSTEM_ROLE_LABELS, type TeamUserDTO, type WorkspaceDTO } from "@powerscape/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Crown, KeyRound, Pencil, RotateCw, Send, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { barSpring, crossFade, instant, pageIn, pageOut } from "../../lib/animations";
import { errorMessage } from "../../api/client";
import { passwordResetSendView } from "../../lib/mailForms";
import { useMailEnabled } from "../../queries/useAppConfig";
import { useMe } from "../../queries/useAuth";
import { useSendTestEmail } from "../../queries/useMail";
import { useProjects } from "../../queries/useProjects";
import {
  useInvitations,
  useResendInvitation,
  useRevokeInvitation,
  useDeleteUser,
  useRevokeUserApiKeys,
  useSendPasswordReset,
  useUpdateUser,
} from "../../queries/useTeam";
import {
  resetWorkspaceQueries,
  useCreateWorkspace,
  useCurrentWorkspace,
  useDeleteWorkspace,
  useIsWorkspaceAdmin,
  useRenameWorkspace,
  useTeamList,
  useHasNoWorkspace,
  useTransferGlobalAdmin,
  useWorkspaces,
} from "../../queries/useWorkspaces";
import { useUiStore } from "../../stores/uiStore";
import { SwatchPicker } from "../tags/TagPicker";
import { useUpdateWorkspaceSettings, useWorkspaceSettings } from "../../queries/useWorkspaceSettings";
import { BackupsSection } from "./BackupsSection";
import { NotificationPreferences } from "./NotificationPreferences";
import { PersonalTagsSection, ProjectTagsSection, TagsSection } from "./TagsSection";
import { ActorAvatar } from "../shared/ActivitySection";
import { Badge, Button, ConfirmDialog, ErrorText, Field, formatDate, Modal, PILL_GROUP, PILL_ITEM, Switch } from "../shared/ui";
import { InviteForm, InviteOutcomeNotice, inviteOutcome, type InviteOutcome, LinkCopyBox } from "../workspaces/InviteForm";

/**
 * Settings' tabs: what applies to the whole app, what applies to the current workspace, and the
 * tags (the workspace's task and project tags and the user's own My board tags).
 */
export type SettingsTab = "global" | "workspace" | "tags";
export const SETTINGS_TABS: { value: SettingsTab; label: string }[] = [
  { value: "global", label: "Global" },
  { value: "workspace", label: "Workspace" },
  { value: "tags", label: "Tags" },
];

/** The Settings tab the URL asks for, from its `tab`; undefined when absent or unknown. */
export function settingsTab(search: unknown): SettingsTab | undefined {
  const asked = (search as { tab?: unknown } | undefined)?.tab;
  return asked === "workspace" || asked === "tags" ? asked : undefined;
}

/**
 * The Settings tabs this user has and the one that is open: the Global Admin has all three, a
 * workspace admin Workspace and Tags, and everyone else only Tags. The URL's `tab` picks one; when
 * it names none (or one the user doesn't have) the first is open.
 */
export function useSettingsTabs(): { tabs: SettingsTab[]; tab: SettingsTab } {
  const me = useMe();
  const isWorkspaceAdmin = useIsWorkspaceAdmin();
  const asked = useRouterState({ select: (s) => settingsTab(s.location.search) });
  const tabs: SettingsTab[] =
    me.systemRole === "global_admin" ? ["global", "workspace", "tags"] : isWorkspaceAdmin ? ["workspace", "tags"] : ["tags"];
  return { tabs, tab: asked !== undefined && tabs.includes(asked) ? asked : tabs[0]! };
}

/**
 * A tab's panel slides in from the side its tab is on (a tab to the right enters from the right)
 * while the other leaves the opposite way; with reduced motion it only cross-fades.
 */
const panelVariants: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: 24 * dir }),
  shown: { opacity: 1, x: 0, transition: pageIn },
  leave: (dir: number) => ({ opacity: 0, x: -24 * dir, transition: pageOut }),
};
const fadeVariants: Variants = {
  enter: { opacity: 0 },
  shown: { opacity: 1, transition: crossFade },
  leave: { opacity: 0, transition: crossFade },
};

/**
 * Settings. The Global tab holds the app-wide settings and is the Global Admin's alone; the
 * Workspace tab holds the current workspace's, for its admins; the Tags tab is everyone's. The open
 * tab is the URL's `tab` (the user's first tab when absent). A member's own account settings
 * (notification preferences, email change, API keys) live on the Profile page.
 */
export function SettingsPage() {
  const navigate = useNavigate();
  const { tabs, tab } = useSettingsTabs();
  const current = useCurrentWorkspace();
  const reduced = useReducedMotion() ?? false;
  // The panel's slide direction follows the tab's place in the row: the last tab change decides it.
  const index = SETTINGS_TABS.findIndex((t) => t.value === tab);
  const [shown, setShown] = useState({ index, dir: 1 });
  if (shown.index !== index) setShown({ index, dir: index > shown.index ? 1 : -1 });
  const dir = shown.dir;
  const choose = (next: SettingsTab) =>
    void navigate({ to: ".", search: next === tabs[0] ? {} : { tab: next }, replace: true } as never);
  return (
    // overflow-x-clip: a panel sliding in from the side never shows a horizontal scrollbar.
    <div className="mx-auto max-w-3xl space-y-6 overflow-x-clip p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Settings</h1>
        {tabs.length > 1 && (
          <div role="tablist" aria-label="Settings" className={`${PILL_GROUP} inline-flex`}>
            {SETTINGS_TABS.filter((t) => tabs.includes(t.value)).map(({ value, label }) => (
              <button
                key={value}
                type="button"
                role="tab"
                id={`settings-tab-${value}`}
                aria-selected={tab === value}
                aria-controls="settings-panel"
                tabIndex={tab === value ? 0 : -1}
                title={value === "workspace" && current ? `Settings for ${current.name}` : undefined}
                onClick={() => choose(value)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  const step = e.key === "ArrowRight" ? 1 : -1;
                  const other = tabs[(tabs.indexOf(value) + step + tabs.length) % tabs.length]!;
                  choose(other);
                  document.getElementById(`settings-tab-${other}`)?.focus();
                }}
                className={`${PILL_ITEM} relative ${tab === value ? "text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}
              >
                {/* One highlight that slides between the tabs. */}
                {tab === value && (
                  <motion.span
                    layoutId="settings-tab-pill"
                    aria-hidden
                    className="absolute inset-0 rounded-full bg-zinc-800"
                    transition={reduced ? instant : barSpring}
                  />
                )}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div
          key={tab}
          id="settings-panel"
          role={tabs.length > 1 ? "tabpanel" : undefined}
          aria-labelledby={tabs.length > 1 ? `settings-tab-${tab}` : undefined}
          className="space-y-6"
          custom={dir}
          variants={reduced ? fadeVariants : panelVariants}
          initial="enter"
          animate="shown"
          exit="leave"
        >
          {tab === "global" ? <GlobalSettings /> : tab === "workspace" ? <GeneralSection /> : <TagSettings />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/**
 * The Global tab: the admin's account, the workspaces, mail, the notification template, backups,
 * invitations and users.
 */
function GlobalSettings() {
  const me = useMe();
  const isAdmin = me.systemRole === "global_admin";
  const mailEnabled = useMailEnabled();
  return (
    <>
      <section className="card">
        <h2 className="mb-3 font-semibold">Your account</h2>
        <dl className="grid grid-cols-[120px_1fr] gap-y-2">
          <dt className="text-zinc-500">Name</dt>
          {/* min-w-0 + break-anywhere: a long name or email wraps inside its cell instead of
              stretching the grid and overflowing the card. */}
          <dd className="min-w-0 break-anywhere">{me.displayName}</dd>
          <dt className="text-zinc-500">Email</dt>
          <dd className="min-w-0 break-anywhere">{me.email}</dd>
          <dt className="text-zinc-500">Role</dt>
          <dd>
            <Badge tone={isAdmin ? "indigo" : "zinc"}>{SYSTEM_ROLE_LABELS[me.systemRole]}</Badge>
          </dd>
        </dl>
      </section>
      <WorkspacesSection />
      {mailEnabled && <MailSection />}
      <NotificationPreferences mode="template" />
      <BackupsSection />
      <InvitationsSection />
      <UsersSection />
    </>
  );
}

/**
 * The Tags tab: the current workspace's task and project tags and the user's own My board tags.
 * The workspace's lists need a workspace; the personal list is the user's own.
 */
function TagSettings() {
  const noWorkspace = useHasNoWorkspace();
  return (
    <>
      {!noWorkspace && <TagsSection />}
      <PersonalTagsSection />
      {!noWorkspace && <ProjectTagsSection />}
    </>
  );
}

/** Every IANA zone the browser knows, with `current` kept in the list even if it doesn't. */
function timeZoneOptions(current: string | undefined): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const zones = new Set(intl.supportedValuesOf?.("timeZone") ?? []);
  zones.add("UTC");
  if (current) zones.add(current);
  return [...zones].sort();
}

/** Settings > General: the current workspace's working calendar and time zone. */
export function GeneralSection() {
  // The Global Admin and the workspace's admins change these.
  const isAdmin = useIsWorkspaceAdmin();
  const current = useCurrentWorkspace();
  const { data: settings } = useWorkspaceSettings();
  const update = useUpdateWorkspaceSettings();
  const toast = useUiStore((s) => s.toast);
  const zones = useMemo(() => timeZoneOptions(settings?.timeZone), [settings?.timeZone]);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  return (
    <section id="general" className="card scroll-mt-6 space-y-3">
      <div className="min-w-0">
        <h2 className="font-semibold">General</h2>
        <p className="text-xs wrap-anywhere text-zinc-500">
          For the current workspace{current ? `, ${current.name}` : ""}. Switch workspace in the header to change another one's.
          {isAdmin ? "" : " Only admins can change these."}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-56 flex-1">
          <span className="font-medium">Working weekends</span>
          <span className="block text-xs text-zinc-500">
            {settings?.workingWeekends
              ? "Saturdays and Sundays are working days. Phases and projects can start and end on any day, and moving them counts every day."
              : "Phases and projects start and end on weekdays, and moving them skips weekends."}
          </span>
        </div>
        <Switch
          label="Working weekends"
          hideLabel
          checked={settings?.workingWeekends ?? false}
          disabled={!isAdmin || settings === undefined || update.isPending}
          title={isAdmin ? undefined : "Only admins can change this"}
          onChange={(on) => update.mutate({ workingWeekends: on }, { onError })}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-56 flex-1">
          <span className="font-medium">Unscheduled board colour</span>
          <span className="block text-xs text-zinc-500">The colour this workspace's Unscheduled board wears for everyone.</span>
        </div>
        {isAdmin ? (
          <SwatchPicker
            value={(settings?.teamBoardColor ?? DEFAULT_TEAM_BOARD_COLOR).toLowerCase()}
            onChange={(teamBoardColor) => update.mutate({ teamBoardColor }, { onError })}
            label="Unscheduled board colour"
          />
        ) : (
          <span
            role="img"
            aria-label="Unscheduled board colour"
            title="Only admins can change this"
            className="size-5 rounded-full border border-zinc-600"
            style={{ backgroundColor: settings?.teamBoardColor ?? DEFAULT_TEAM_BOARD_COLOR }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-56 flex-1">
          <span className="font-medium">Time zone</span>
          <span className="block text-xs text-zinc-500">What "today", due dates and reminder times are read in for this workspace.</span>
        </div>
        <select
          aria-label="Time zone"
          className="input w-auto max-w-full min-w-0"
          value={settings?.timeZone ?? ""}
          disabled={!isAdmin || settings === undefined || update.isPending}
          onChange={(e) => update.mutate({ timeZone: e.target.value }, { onError })}
        >
          {settings === undefined && <option value="">Loading…</option>}
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}

/**
 * Settings > Workspaces (the Global Admin): create, rename and delete workspaces. Only an empty
 * workspace (no projects, archived ones included, and no backlog tasks) can be deleted, and never
 * the last one; the server says why when it refuses.
 */
export function WorkspacesSection() {
  const me = useMe();
  const qc = useQueryClient();
  const { data: workspaces = [] } = useWorkspaces();
  const create = useCreateWorkspace();
  const rename = useRenameWorkspace();
  const remove = useDeleteWorkspace();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [deleting, setDeleting] = useState<WorkspaceDTO | null>(null);

  function add(e: FormEvent) {
    e.preventDefault();
    create.mutate(newName.trim(), {
      onSuccess: (w) => {
        setNewName("");
        toast({ message: `Created ${w.name}. Switch to it in the header to fill it.` });
      },
      onError,
    });
  }

  function save(e: FormEvent, id: number) {
    e.preventDefault();
    rename.mutate({ id, name: draft.trim() }, { onSuccess: () => setEditing(null), onError });
  }

  function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    remove.mutate(target.id, {
      onSuccess: () => {
        setDeleting(null);
        toast({ message: `Deleted ${target.name}.` });
        // Deleting the current workspace moves the user to another one: refresh in place to its data.
        if (target.id === me.currentWorkspaceId) void resetWorkspaceQueries(qc, { keepOnScreen: true });
      },
      onError: (err) => {
        setDeleting(null);
        onError(err);
      },
    });
  }

  return (
    <section id="workspaces" className="card scroll-mt-6 space-y-3" aria-label="Workspaces">
      <div>
        <h2 className="font-semibold">Workspaces</h2>
        <p className="text-xs text-zinc-500">
          Each workspace has its own roadmap, backlog, tags, members and working calendar. A workspace can be deleted only when it has no
          projects (archived ones included) and no backlog tasks, and the last one can't be deleted.
        </p>
      </div>
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field label="New workspace">
            <input className="input" required maxLength={100} value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Field>
        </div>
        <Button type="submit" variant="primary" className="py-2" disabled={create.isPending || !newName.trim()}>
          Create workspace
        </Button>
      </form>
      <ul className="max-h-96 divide-y divide-zinc-800 overflow-y-auto">
        {workspaces.map((w) => (
          <li key={w.id} className="py-2">
            {editing === w.id ? (
              <form onSubmit={(e) => save(e, w.id)} className="flex flex-wrap items-end gap-2">
                <div className="min-w-48 flex-1">
                  <Field label={`Name of ${w.name}`}>
                    <input
                      className="input"
                      required
                      autoFocus
                      maxLength={100}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                    />
                  </Field>
                </div>
                <Button type="submit" variant="primary" disabled={rename.isPending || !draft.trim()}>
                  Save
                </Button>
                <Button onClick={() => setEditing(null)}>Cancel</Button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="min-w-0 truncate font-medium" title={w.name}>
                    {w.name}
                  </span>
                  {w.id === me.currentWorkspaceId && (
                    <span className="shrink-0">
                      <Badge tone="indigo">Current</Badge>
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    aria-label={`Rename ${w.name}`}
                    title="Rename"
                    onClick={() => {
                      setEditing(w.id);
                      setDraft(w.name);
                    }}
                  >
                    <Pencil size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Delete ${w.name}`}
                    title={workspaces.length === 1 ? "The last workspace can't be deleted" : "Delete"}
                    disabled={workspaces.length === 1}
                    onClick={() => setDeleting(w)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete workspace?"
        message={`Delete ${deleting?.name ?? ""}? Its tags and memberships are removed for good. Only a workspace with no projects and no backlog tasks can be deleted.`}
        confirmLabel="Delete workspace"
        danger
        busy={remove.isPending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}

/** Settings > Email: admins check the mail setup — password or OAuth sign-in —
 * with a test email, to their own address or any other one, without inviting anyone. Shown only while mail is on. */
export function MailSection() {
  const me = useMe();
  const send = useSendTestEmail();
  const { data: settings } = useWorkspaceSettings();
  const updateSettings = useUpdateWorkspaceSettings();
  const toast = useUiStore((s) => s.toast);
  const [to, setTo] = useState("");
  const [result, setResult] = useState<{ sent: boolean; to: string; error?: string } | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    send.mutate(to.trim() || undefined, {
      onSuccess: setResult,
      onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
    });
  }

  return (
    <section id="mail" className="card scroll-mt-6 space-y-3">
      <div>
        <h2 className="font-semibold">Email</h2>
        <p className="text-xs text-zinc-500">
          This workspace emails invitations, password resets and notifications through its mail server. Send a test email to check the
          setup, to your own address or to another one to check delivery elsewhere.
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-56 flex-1">
          <span className="font-medium">Email notifications</span>
          <span className="block text-xs text-zinc-500">
            {settings?.emailNotifications === false
              ? "Off: no notification emails are sent to anyone, whatever people chose for themselves, until you switch this back on. Notifications in the app are not affected."
              : "On: notifications are emailed as each person chose in their Notifications settings. When switched off, no notification emails are sent to anyone until it is switched back on; notifications in the app are not affected."}
          </span>
        </div>
        <Switch
          label="Email notifications"
          hideLabel
          checked={settings?.emailNotifications ?? true}
          disabled={settings === undefined || updateSettings.isPending}
          onChange={(on) =>
            updateSettings.mutate({ emailNotifications: on }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) })
          }
        />
      </div>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <Field label="Send to" hint={`Leave empty to use your own address (${me.email}).`}>
            <input
              type="email"
              className="input"
              autoComplete="off"
              placeholder={me.email}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </Field>
        </div>
        <Button type="submit" variant="primary" className="py-2" disabled={send.isPending}>
          <Send size={14} /> {send.isPending ? "Sending…" : "Send test email"}
        </Button>
      </form>
      {result?.sent && (
        <p className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
          Test email sent to {result.to}. Check the inbox.
        </p>
      )}
      {result && !result.sent && (
        <p className="rounded-lg border border-amber-900 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
          The test email to {result.to} did not go out{result.error ? `: ${result.error}` : "."}
        </p>
      )}
    </section>
  );
}

function InvitationsSection() {
  const { data: invitations = [] } = useInvitations(true);
  const { data: workspaces = [] } = useWorkspaces();
  const { data: projectList } = useProjects();
  const resend = useResendInvitation();
  const revoke = useRevokeInvitation();
  const mailEnabled = useMailEnabled();
  const toast = useUiStore((s) => s.toast);
  const [resent, setResent] = useState<InviteOutcome | null>(null);
  const [resendingId, setResendingId] = useState<number | null>(null);
  // Projects can be granted from the current workspace (the one whose projects are loaded).
  const projects = (projectList?.projects ?? [])
    .filter((p) => p.status !== "archived")
    .map((p) => ({ id: p.id, name: p.name, workspaceId: p.workspaceId }));

  function resendOne(id: number, emailOf: string) {
    setResendingId(id);
    resend.mutate(id, {
      onSuccess: (result) => {
        setResendingId(null);
        if ("emailSent" in result && result.emailSent) toast({ message: `Invitation sent to ${emailOf}.` });
        else setResent(inviteOutcome(emailOf, result));
      },
      onError: (err) => {
        setResendingId(null);
        toast({ message: errorMessage(err), tone: "error" });
      },
    });
  }

  return (
    <section className="card space-y-4" aria-label="Invite people">
      <div>
        <h2 className="font-semibold">Invite people</h2>
        <p className="text-xs text-zinc-500">
          {mailEnabled
            ? "Invitations are emailed to the address. Links are valid for 7 days."
            : "Invitation links are valid for 7 days. This instance sends no email, so send the link to the person yourself."}{" "}
          Pick the workspaces they join, each as member or admin, and optionally projects in the current workspace. An address that already has an
          account is added straight away.
        </p>
      </div>
      <InviteForm workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))} projects={projects} />
      <InviteOutcomeNotice outcome={resent} />
      {invitations.length > 0 && (
        <div>
          <h3 className="label">Pending</h3>
          <ul className="divide-y divide-zinc-800">
            {invitations.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate" title={inv.email}>
                      {inv.email}
                    </span>
                    <span className="shrink-0 text-xs text-zinc-500">expires {formatDate(inv.expiresAt.slice(0, 10))}</span>
                  </span>
                  <GrantChips
                    grants={[
                      ...inv.workspaces.map((g) => ({ key: `w${g.workspaceId}`, text: g.role === "admin" ? `${g.workspaceName} · Admin` : g.workspaceName })),
                      ...inv.projects.map((g) => ({ key: `p${g.projectId}`, text: `${g.projectName} · ${g.role}` })),
                    ]}
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {mailEnabled && (
                    <Button
                      variant="ghost"
                      disabled={resendingId === inv.id}
                      aria-label={`Resend the invitation to ${inv.email}`}
                      title="Issue a new link and email it again"
                      onClick={() => resendOne(inv.id, inv.email)}
                    >
                      <RotateCw size={14} />
                    </Button>
                  )}
                  <Button variant="ghost" aria-label={`Revoke invitation for ${inv.email}`} onClick={() => revoke.mutate(inv.id)}>
                    <Trash2 size={14} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A wrapping row of small chips (workspaces and roles), each truncated with its full text on hover. */
function GrantChips({ grants }: { grants: { key: string; text: string }[] }) {
  if (grants.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-wrap gap-1" aria-label="Workspaces">
      {grants.map((g) => (
        <li key={g.key} className="max-w-[14rem] min-w-0">
          <span className="block truncate rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300 ring-1 ring-zinc-500/30 ring-inset" title={g.text}>
            {g.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Settings > Team: every user with the workspaces they belong to and their role in each, the Global
 * Admin marked. There is no system role picker: the only change of system role is a transfer of
 * Global Admin, from "Transfer Global Admin…" on the new holder's row.
 */
function UsersSection() {
  const me = useMe();
  const navigate = useNavigate();
  const { data: users = [] } = useTeamList();
  const update = useUpdateUser();
  const sendReset = useSendPasswordReset();
  const mailEnabled = useMailEnabled();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [resetLink, setResetLink] = useState<{ email: string; url: string; notice: string } | null>(null);
  const [resettingId, setResettingId] = useState<number | null>(null);
  const revokeKeys = useRevokeUserApiKeys();
  const [revokingKeysOf, setRevokingKeysOf] = useState<{ id: number; displayName: string } | null>(null);
  const [transferTo, setTransferTo] = useState<TeamUserDTO | null>(null);
  const removeUser = useDeleteUser();
  const [deleting, setDeleting] = useState<TeamUserDTO | null>(null);

  function confirmDeleteUser() {
    if (!deleting) return;
    const who = deleting;
    removeUser.mutate(who.id, {
      onSuccess: () => {
        setDeleting(null);
        toast({ message: `Deleted ${who.displayName}.` });
      },
      onError: (err) => {
        setDeleting(null);
        onError(err);
      },
    });
  }

  /** Revoke every API key of the user, so no MCP client can act as them any more. */
  function confirmRevokeKeys() {
    if (!revokingKeysOf) return;
    const who = revokingKeysOf;
    revokeKeys.mutate(who.id, {
      onSuccess: ({ revoked }) => {
        setRevokingKeysOf(null);
        toast({
          message:
            revoked === 0
              ? `${who.displayName} had no active API keys.`
              : `Revoked ${revoked} API key${revoked === 1 ? "" : "s"} of ${who.displayName}.`,
        });
      },
      onError: (err) => {
        setRevokingKeysOf(null);
        onError(err);
      },
    });
  }

  function sendPasswordReset(id: number, emailOf: string) {
    setResettingId(id);
    sendReset.mutate(id, {
      onSuccess: (result) => {
        setResettingId(null);
        const view = passwordResetSendView(result, emailOf);
        if (view.kind === "sent") toast({ message: view.message });
        // The hand-over link exists only when mail is off or the send failed; the token was
        // shown once, so it is kept here for the admin to copy.
        else if (result.resetUrl) setResetLink({ email: emailOf, url: result.resetUrl, notice: view.message });
        else toast({ message: view.message, tone: "error" });
      },
      onError: (err) => {
        setResettingId(null);
        onError(err);
      },
    });
  }

  return (
    <section className="card space-y-3" aria-label="People">
      <h2 className="font-semibold">People</h2>
      <ul className="divide-y divide-zinc-800">
        {users.map((u) => {
          const isGlobalAdmin = u.systemRole === "global_admin";
          return (
            <li key={u.id} data-user-row={u.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5 first:pt-1 last:pb-1">
              {/* Avatar, name line and email, then the workspace chips: the same shape on every row.
                  A long name or email truncates (hover for the full value); on a narrow window the
                  actions wrap below, lined up with the text, rather than being cut off. */}
              <div className={`flex min-w-56 flex-1 items-start gap-3 ${u.isActive ? "" : "opacity-50"}`}>
                <span className="mt-0.5 [&>*]:size-8 [&>*]:text-xs">
                  <ActorAvatar actor={{ id: u.id, name: u.displayName, avatarUrl: u.avatarUrl, accentColor: u.accentColor }} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                    <span className="min-w-0 truncate" title={u.displayName}>
                      {u.displayName}
                    </span>
                    {u.id === me.id && (
                      <span className="shrink-0">
                        <Badge tone="zinc">You</Badge>
                      </span>
                    )}
                    {isGlobalAdmin && (
                      <span className="shrink-0">
                        <Badge tone="indigo">{SYSTEM_ROLE_LABELS.global_admin}</Badge>
                      </span>
                    )}
                    {!u.isActive && (
                      <span className="shrink-0">
                        <Badge tone="rose">Deactivated</Badge>
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-zinc-500" title={u.email}>
                    {u.email}
                  </div>
                  <div className="mt-2">
                    {u.workspaces.length === 0 ? (
                      <p className="text-xs text-zinc-500">{isGlobalAdmin ? "Enters every workspace" : "In no workspace"}</p>
                    ) : (
                      <GrantChips grants={u.workspaces.map((w) => ({ key: `w${w.id}`, text: w.role === "admin" ? `${w.name} · Admin` : w.name }))} />
                    )}
                  </div>
                </div>
              </div>
              {u.id !== me.id && (
                <div className="ml-11 flex shrink-0 items-center gap-1 sm:ml-0">
                  <Button
                    variant="ghost"
                    className="size-8 shrink-0 px-0!"
                    disabled={resettingId === u.id}
                    aria-label={`Reset password of ${u.displayName}`}
                    title={mailEnabled ? "Reset password: email this person a link to choose a new one" : "Reset password: no email here, so you get the link to hand over"}
                    onClick={() => sendPasswordReset(u.id, u.email)}
                  >
                    <Send size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    className="size-8 shrink-0 px-0!"
                    aria-label={`Revoke API keys of ${u.displayName}`}
                    title="Revoke API keys: sign out every MCP client this person has"
                    onClick={() => setRevokingKeysOf({ id: u.id, displayName: u.displayName })}
                  >
                    <KeyRound size={15} />
                  </Button>
                  {me.systemRole === "global_admin" && u.isActive && (
                    <Button
                      variant="ghost"
                      className="size-8 shrink-0 px-0!"
                      aria-label={`Transfer Global Admin to ${u.displayName}`}
                      title="Transfer Global Admin: hand the role to this person"
                      onClick={() => setTransferTo(u)}
                    >
                      <Crown size={15} />
                    </Button>
                  )}
                  {/* Only a deactivated account can be deleted, in the slot the transfer leaves free. */}
                  {me.systemRole === "global_admin" && !u.isActive && (
                    <Button
                      variant="ghost"
                      className="size-8 shrink-0 px-0! text-rose-400! hover:bg-rose-500/10! hover:text-rose-300!"
                      aria-label={`Delete ${u.displayName} permanently`}
                      title="Delete permanently: remove this account for good"
                      onClick={() => setDeleting(u)}
                    >
                      <Trash2 size={15} />
                    </Button>
                  )}
                  <span aria-hidden className="mx-1 h-5 w-px bg-zinc-800" />
                  <Button
                    className="w-28"
                    disabled={isGlobalAdmin}
                    title={isGlobalAdmin ? "The Global Admin's account can't be deactivated" : undefined}
                    onClick={() => update.mutate({ id: u.id, isActive: !u.isActive }, { onError })}
                  >
                    {u.isActive ? "Deactivate" : "Reactivate"}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {resetLink && (
        <div className="space-y-2">
          <p className="text-sm text-amber-200">
            {resetLink.notice} <span className="text-zinc-400">For {resetLink.email}:</span>
          </p>
          <LinkCopyBox label="Password reset link (shown once, works for one hour):" url={resetLink.url} />
        </div>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="Delete user permanently?"
        message={`Delete ${deleting?.displayName ?? ""} (${deleting?.email ?? ""}) for good? Their account and My board are removed, tasks they owned become unassigned, and any project they still own passes to you. Their comments and activity stay, shown as "Former member". This can't be undone.`}
        confirmLabel="Delete permanently"
        danger
        busy={removeUser.isPending}
        onConfirm={confirmDeleteUser}
        onCancel={() => setDeleting(null)}
      />
      <ConfirmDialog
        open={revokingKeysOf !== null}
        title="Revoke API keys?"
        message={`Every active API key of ${revokingKeysOf?.displayName ?? ""} stops working at once. They can create new ones from their profile.`}
        confirmLabel="Revoke API keys"
        danger
        busy={revokeKeys.isPending}
        onConfirm={confirmRevokeKeys}
        onCancel={() => setRevokingKeysOf(null)}
      />
      <TransferAdminDialog
        user={transferTo}
        onClose={() => setTransferTo(null)}
        onTransferred={(name) => {
          setTransferTo(null);
          toast({ message: `${name} is now the Global Admin.` });
          // Settings is the Global Admin's page: it closes for the old holder.
          void navigate({ to: "/" });
        }}
      />
    </section>
  );
}

/**
 * Confirms handing the Global Admin role to `user`: names them and asks for the current Global
 * Admin's password, which the server checks before swapping the roles.
 */
export function TransferAdminDialog({
  user,
  onClose,
  onTransferred,
}: {
  user: Pick<TeamUserDTO, "id" | "displayName"> | null;
  onClose: () => void;
  onTransferred: (name: string) => void;
}) {
  const transfer = useTransferGlobalAdmin();
  const [password, setPassword] = useState("");

  function close() {
    setPassword("");
    transfer.reset();
    onClose();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const name = user.displayName;
    transfer.mutate(
      { targetUserId: user.id, password },
      {
        onSuccess: () => {
          setPassword("");
          onTransferred(name);
        },
      },
    );
  }

  return (
    <Modal
      open={user !== null}
      onOpenChange={(next) => !next && close()}
      title="Transfer Global Admin"
      description={`Make ${user?.displayName ?? ""} the Global Admin? There is only one: you become a member, staying an admin of every workspace, and lose access to Settings.`}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Your password">
          <input type="password" className="input" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorText error={transfer.error} />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={transfer.isPending || password === ""}>
            Transfer Global Admin
          </Button>
        </div>
      </form>
    </Modal>
  );
}
