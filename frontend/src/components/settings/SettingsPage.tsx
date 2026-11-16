import {
  NOTIFICATION_HOUR_CHOICES,
  notificationEmailKey,
  type NotificationRowKey,
  type NotificationSettings,
  type SystemRole,
} from "@powerscape/shared";
import { Link } from "@tanstack/react-router";
import { Check, Copy, KeyRound, MailPlus, RotateCw, Send, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { invitationSendView, passwordResetSendView, type MailSendView } from "../../lib/mailForms";
import { useMailEnabled } from "../../queries/useAppConfig";
import { useMe, useUpdateProfile } from "../../queries/useAuth";
import { useSendTestEmail } from "../../queries/useMail";
import {
  useCreateInvitation,
  useInvitations,
  useResendInvitation,
  useRevokeInvitation,
  useRevokeUserApiKeys,
  useSendPasswordReset,
  useUpdateUser,
  useUsers,
} from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { useUpdateWorkspaceSettings, useWorkspaceSettings } from "../../queries/useWorkspaceSettings";
import { filterTags } from "../../lib/tags";
import { useCreateTag, useDeleteTag, useTags, useUpdateTag } from "../../queries/useTags";
import { SwatchPicker } from "../tags/TagPicker";
import { TagChip } from "../tags/TagChip";
import { Badge, Button, ConfirmDialog, ErrorText, Field, formatDate, Switch } from "../shared/ui";

export function SettingsPage() {
  const me = useMe();
  const isAdmin = me.systemRole === "admin";
  const mailEnabled = useMailEnabled();
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <h1 className="text-lg font-semibold">Settings</h1>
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
            <Badge tone={isAdmin ? "indigo" : "zinc"}>{me.systemRole}</Badge>
          </dd>
        </dl>
      </section>
      <GeneralSection />
      {isAdmin && mailEnabled && <MailSection />}
      <NotificationsSection />
      <TagsSection />
      {isAdmin && <InvitationsSection />}
      {isAdmin && <UsersSection />}
    </div>
  );
}

/** Settings > General: workspace-wide settings. Everyone sees them; system admins change them. */
export function GeneralSection() {
  const me = useMe();
  const isAdmin = me.systemRole === "admin";
  const { data: settings } = useWorkspaceSettings();
  const update = useUpdateWorkspaceSettings();
  const toast = useUiStore((s) => s.toast);
  return (
    <section id="general" className="card scroll-mt-6 space-y-3">
      <div>
        <h2 className="font-semibold">General</h2>
        <p className="text-xs text-zinc-500">For the whole workspace.{isAdmin ? "" : " Only admins can change these."}</p>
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
          onChange={(on) =>
            update.mutate({ workingWeekends: on }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) })
          }
        />
      </div>
    </section>
  );
}

/** Settings > Email (Phase 6.23): admins check the mail setup — password or OAuth sign-in —
 * with a test email to their own address, without inviting anyone. Shown only while mail is on. */
export function MailSection() {
  const me = useMe();
  const send = useSendTestEmail();
  const toast = useUiStore((s) => s.toast);
  const [result, setResult] = useState<{ sent: boolean; error?: string } | null>(null);
  return (
    <section id="mail" className="card scroll-mt-6 space-y-3">
      <div>
        <h2 className="font-semibold">Email</h2>
        <p className="text-xs text-zinc-500">
          This workspace emails invitations, password resets and notifications through its mail server. Send a test email to your own
          address to check the setup.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          disabled={send.isPending}
          onClick={() =>
            send.mutate(undefined, {
              onSuccess: setResult,
              onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
            })
          }
        >
          <Send size={14} /> {send.isPending ? "Sending…" : "Send test email"}
        </Button>
        {result?.sent && (
          <p className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
            Test email sent to {me.email}. Check your inbox.
          </p>
        )}
        {result && !result.sent && (
          <p className="rounded-lg border border-amber-900 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
            The test email did not go out{result.error ? `: ${result.error}` : "."}
          </p>
        )}
      </div>
    </section>
  );
}

/** Hours as a label: "1 hour", "24 hours", "2 days", "1 week". */
function hoursLabel(hours: number): string {
  if (hours % 168 === 0) return hours === 168 ? "1 week" : `${hours / 168} weeks`;
  if (hours % 24 === 0) return hours === 24 ? "1 day" : `${hours / 24} days`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

type HoursKey = "dueSoonHours" | "overdueAfterHours";

interface NotificationRow {
  key: NotificationRowKey;
  label: string;
  hint: string;
  hours?: { key: HoursKey; label: string };
}

/** Settings > Notifications (Phase 6.13): each row has an In-app and an Email switch. */
const NOTIFICATION_GROUPS: { heading: string; rows: NotificationRow[] }[] = [
  {
    heading: "Tasks",
    rows: [
      {
        key: "dueSoon",
        label: "Almost due",
        hint: "Before a task's reminder time.",
        hours: { key: "dueSoonHours", label: "Notify me before" },
      },
      { key: "due", label: "Due", hint: "When a task reaches its reminder time." },
      {
        key: "overdue",
        label: "Overdue",
        hint: "When a task is still not done after its reminder time, and when a phase of a project you manage passes its end date with tasks open.",
        hours: { key: "overdueAfterHours", label: "Notify me after" },
      },
      { key: "assigned", label: "Assigned to me", hint: "When a task is given to you." },
      { key: "subscribed", label: "Subscribed to a task", hint: "When you're added as a subscriber of a task." },
      { key: "commentMention", label: "Mentioned in a comment", hint: "When someone @mentions you in a task's comment." },
    ],
  },
  {
    heading: "Projects",
    rows: [
      { key: "projectStarted", label: "Project started", hint: "When a project you're subscribed to starts." },
      { key: "projectCompleted", label: "Project completed", hint: "When a project you're subscribed to is complete." },
      { key: "projectDelayed", label: "Project delayed", hint: "When auto-shift pushes back a project you're subscribed to." },
      { key: "phaseUnblocked", label: "Phase can start", hint: "When a phase you have open tasks in can start, because the phases before it are done." },
      { key: "scheduleConflict", label: "Schedule conflict", hint: "When a project you're subscribed to has a schedule conflict." },
    ],
  },
];

/** Why the Email column is greyed out, or null when email follows the rows. */
function emailBlocker(me: { mailConfigured: boolean; emailNotifications: boolean }): "no-mail" | "master-off" | null {
  if (!me.mailConfigured) return "no-mail";
  if (!me.emailNotifications) return "master-off";
  return null;
}

export function NotificationsSection() {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const settings = me.notificationSettings;
  const blocker = emailBlocker(me);
  const change = (patch: Partial<NotificationSettings>) =>
    update.mutate({ notificationSettings: patch }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) });
  return (
    <section id="notifications" className="card scroll-mt-6 space-y-3">
      <div>
        <h2 className="font-semibold">Notifications</h2>
        <p className="text-xs text-zinc-500">
          Saved to your account. Each notification can reach you in the app, by email, or both. Tasks notify their owner and subscribers
          once their reminder is set; a task without a reminder never does.
        </p>
      </div>
      {blocker === "no-mail" && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">Email isn't set up for this workspace.</p>
      )}
      {blocker === "master-off" && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
          Email is off in your profile.{" "}
          <Link to="/profile" className="text-indigo-300 hover:text-indigo-200 hover:underline">
            Turn it on in your profile
          </Link>
        </p>
      )}
      {NOTIFICATION_GROUPS.map(({ heading, rows }) => (
        <div key={heading}>
          <div className="flex items-end justify-between gap-3 border-b border-zinc-800 pb-1">
            <h3 className="label mb-0">{heading}</h3>
            {/* Column headings for sighted users; each switch carries its full name. */}
            <div aria-hidden className="flex gap-3 text-xs text-zinc-500">
              <span className="w-12 text-center">In-app</span>
              <span className={`w-12 text-center ${blocker ? "opacity-50" : ""}`}>Email</span>
            </div>
          </div>
          <ul className="divide-y divide-zinc-800">
            {rows.map(({ key, label, hint, hours }) => {
              const emailKey = notificationEmailKey(key);
              const anyOn = settings[key] || (!blocker && settings[emailKey]);
              return (
                <li key={key} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div className="min-w-56 flex-1">
                    <span className="font-medium">{label}</span>
                    <span className="block text-xs text-zinc-500">{hint}</span>
                  </div>
                  {hours && (
                    <label className="flex items-center gap-2 text-xs text-zinc-400">
                      {hours.label}
                      <select
                        className="input w-auto py-1 text-xs"
                        disabled={!anyOn}
                        value={settings[hours.key]}
                        onChange={(e) => change({ [hours.key]: Number(e.target.value) })}
                      >
                        {[...new Set([...NOTIFICATION_HOUR_CHOICES, settings[hours.key]])]
                          .sort((a, b) => a - b)
                          .map((h) => (
                            <option key={h} value={h}>
                              {hoursLabel(h)}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <div className="flex gap-3">
                    <span className="flex w-12 justify-center">
                      <Switch label={`${label} — in-app`} hideLabel checked={settings[key]} onChange={(on) => change({ [key]: on })} />
                    </span>
                    <span className="flex w-12 justify-center">
                      <Switch
                        label={`${label} — email`}
                        hideLabel
                        checked={settings[emailKey]}
                        disabled={blocker !== null}
                        title={
                          blocker === "no-mail"
                            ? "Email isn't set up for this workspace"
                            : blocker === "master-off"
                              ? "Email is off in your profile"
                              : undefined
                        }
                        onChange={(on) => change({ [emailKey]: on })}
                      />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** One read-only link with a Copy button: how a mail that could not be sent reaches its person. */
function LinkCopyBox({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-indigo-900 bg-indigo-950/40 p-3">
      <p className="mb-2 text-indigo-200">{label}</p>
      <div className="flex gap-2">
        <input readOnly className="input font-mono text-xs" value={url} onFocus={(e) => e.target.select()} />
        <Button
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

function InvitationsSection() {
  const { data: invitations = [] } = useInvitations(true);
  const create = useCreateInvitation();
  const resend = useResendInvitation();
  const revoke = useRevokeInvitation();
  const mailEnabled = useMailEnabled();
  const toast = useUiStore((s) => s.toast);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<SystemRole>("member");
  const [sent, setSent] = useState<{ view: MailSendView; url: string } | null>(null);
  const [resendingId, setResendingId] = useState<number | null>(null);

  function show(result: { invitation: { email: string }; inviteUrl: string; emailSent: boolean; emailError?: string }) {
    setSent({ view: invitationSendView(result), url: result.inviteUrl });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      { email, systemRole: role },
      {
        onSuccess: (result) => {
          show(result);
          setEmail("");
        },
      },
    );
  }

  function resendOne(id: number, emailOf: string) {
    setResendingId(id);
    resend.mutate(id, {
      onSuccess: (result) => {
        setResendingId(null);
        if (result.emailSent) toast({ message: `Invitation sent to ${emailOf}.` });
        else show(result);
      },
      onError: (err) => {
        setResendingId(null);
        toast({ message: errorMessage(err), tone: "error" });
      },
    });
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">Invite people</h2>
        <p className="text-xs text-zinc-500">
          {mailEnabled
            ? "Invitations are emailed to the address. Links are valid for 7 days."
            : "Invitation links are valid for 7 days. This instance sends no email, so send the link to the person yourself."}
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Field label="Email">
            <input type="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        <Field label="Role">
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as SystemRole)}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
        </Field>
        <Button type="submit" variant="primary" className="py-2" disabled={create.isPending}>
          <MailPlus size={14} /> {mailEnabled ? "Email invitation" : "Create invitation"}
        </Button>
      </form>
      <ErrorText error={create.error} />
      {sent &&
        (sent.view.kind === "sent" ? (
          <p className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">{sent.view.message}</p>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-amber-200">{sent.view.message}</p>
            <LinkCopyBox label="Invitation link (shown once):" url={sent.url} />
          </div>
        ))}
      {invitations.length > 0 && (
        <div>
          <h3 className="label">Pending</h3>
          <ul className="divide-y divide-zinc-800">
            {invitations.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate" title={inv.email}>{inv.email}</span>
                  <span className="shrink-0"><Badge>{inv.systemRole}</Badge></span>
                  <span className="shrink-0 text-xs text-zinc-500">expires {formatDate(inv.expiresAt.slice(0, 10))}</span>
                </span>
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

function UsersSection() {
  const me = useMe();
  const { data: users = [] } = useUsers();
  const update = useUpdateUser();
  const sendReset = useSendPasswordReset();
  const mailEnabled = useMailEnabled();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [resetLink, setResetLink] = useState<{ email: string; url: string; notice: string } | null>(null);
  const [resettingId, setResettingId] = useState<number | null>(null);
  const revokeKeys = useRevokeUserApiKeys();
  const [revokingKeysOf, setRevokingKeysOf] = useState<{ id: number; displayName: string } | null>(null);

  /** Phase 6.16: revoke every API key of the user, so no MCP client can act as them any more. */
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
    <section className="card space-y-3">
      <h2 className="font-semibold">People</h2>
      <ul className="divide-y divide-zinc-800">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            {/* A long name or email truncates (hover for the full value) instead of pushing the
                actions onto their own left-aligned line, and the action cluster never wraps itself. */}
            <div className={`min-w-0 flex-1 ${u.isActive ? "" : "opacity-50"}`}>
              <div className="flex items-center gap-1.5 font-medium">
                <span className="min-w-0 truncate" title={u.displayName}>{u.displayName}</span>
                {!u.isActive && <span className="shrink-0"><Badge tone="rose">Deactivated</Badge></span>}
              </div>
              <div className="truncate text-xs text-zinc-500" title={u.email}>{u.email}</div>
            </div>
            {u.id === me.id ? (
              <span className="shrink-0"><Badge tone="indigo">You</Badge></span>
            ) : (
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="ghost"
                  disabled={resettingId === u.id}
                  title={mailEnabled ? "Email this person a link to choose a new password" : "No email here: you get the link to hand over"}
                  onClick={() => sendPasswordReset(u.id, u.email)}
                >
                  <Send size={14} /> Reset password
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Revoke API keys of ${u.displayName}`}
                  title="Revoke every API key this person has, signing their MCP clients out"
                  onClick={() => setRevokingKeysOf({ id: u.id, displayName: u.displayName })}
                >
                  <KeyRound size={14} /> Revoke API keys
                </Button>
                <select
                  aria-label={`Role for ${u.displayName}`}
                  className="input w-auto py-1 text-xs"
                  value={u.systemRole}
                  onChange={(e) => update.mutate({ id: u.id, systemRole: e.target.value as SystemRole }, { onError })}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <Button onClick={() => update.mutate({ id: u.id, isActive: !u.isActive }, { onError })}>
                  {u.isActive ? "Deactivate" : "Reactivate"}
                </Button>
              </div>
            )}
          </li>
        ))}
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
        open={revokingKeysOf !== null}
        title="Revoke API keys?"
        message={`Every active API key of ${revokingKeysOf?.displayName ?? ""} stops working at once. They can create new ones from their profile.`}
        confirmLabel="Revoke API keys"
        danger
        busy={revokeKeys.isPending}
        onConfirm={confirmRevokeKeys}
        onCancel={() => setRevokingKeysOf(null)}
      />
    </section>
  );
}

function TagsSection() {
  const me = useMe();
  const { data: tags = [] } = useTags();
  const create = useCreateTag();
  const update = useUpdateTag();
  const remove = useDeleteTag();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string>("#6366f1");
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState({ name: "", color: "" });
  const [confirming, setConfirming] = useState<number | null>(null);

  function add(e: FormEvent) {
    e.preventDefault();
    create.mutate({ name: newName, color: newColor }, { onSuccess: () => setNewName(""), onError });
  }

  function save(e: FormEvent, id: number) {
    e.preventDefault();
    update.mutate({ id, ...draft }, { onSuccess: () => setEditing(null), onError });
  }

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="font-semibold">Tags</h2>
        <p className="text-xs text-zinc-500">
          Shared by everyone. Only the person who created a tag, or an admin, can change or delete it. Deleting a tag removes it from every task.
        </p>
      </div>
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label="New tag">
            <input className="input" required maxLength={40} value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Field>
        </div>
        <SwatchPicker value={newColor} onChange={setNewColor} label="New tag colour" />
        <Button type="submit" variant="primary" className="py-2" disabled={create.isPending || !newName.trim()}>
          Add tag
        </Button>
      </form>
      {tags.length === 0 ? (
        <p className="text-zinc-500">No tags yet.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {filterTags(tags, "").map((tag) => (
            <li key={tag.id} className="py-2">
              {editing === tag.id ? (
                <form onSubmit={(e) => save(e, tag.id)} className="flex flex-wrap items-end gap-3">
                  <div className="min-w-48 flex-1">
                    <Field label={`Name of ${tag.name}`}>
                      <input
                        className="input"
                        required
                        maxLength={40}
                        autoFocus
                        value={draft.name}
                        onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                        onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                      />
                    </Field>
                  </div>
                  <SwatchPicker value={draft.color} onChange={(color) => setDraft((d) => ({ ...d, color }))} label={`Colour of ${tag.name}`} />
                  <Button type="submit" variant="primary" disabled={update.isPending || !draft.name.trim()}>
                    Save
                  </Button>
                  <Button onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TagChip tag={tag} />
                  {confirming === tag.id ? (
                    <div role="alertdialog" aria-label={`Delete ${tag.name}`} className="flex items-center gap-2">
                      <span className="text-xs text-zinc-300">Delete "{tag.name}" and remove it from every task?</span>
                      <Button
                        variant="danger"
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(tag.id, { onSuccess: () => setConfirming(null), onError })}
                      >
                        Delete
                      </Button>
                      <Button onClick={() => setConfirming(null)}>Cancel</Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setEditing(tag.id);
                          setDraft({ name: tag.name, color: tag.color });
                        }}
                      >
                        Edit<span className="sr-only"> {tag.name}</span>
                      </Button>
                      <Button variant="ghost" aria-label={`Delete tag ${tag.name}`} onClick={() => setConfirming(tag.id)}>
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {me.systemRole !== "admin" && tags.length > 0 && (
        <p className="text-xs text-zinc-500">Changes to tags you did not create are refused.</p>
      )}
    </section>
  );
}
