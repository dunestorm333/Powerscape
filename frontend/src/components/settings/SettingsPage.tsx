import { SYSTEM_ROLE_LABELS, type SystemRole } from "@powerscape/shared";
import { Check, Copy, KeyRound, MailPlus, RotateCw, Send, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { invitationSendView, passwordResetSendView, type MailSendView } from "../../lib/mailForms";
import { useMailEnabled } from "../../queries/useAppConfig";
import { useMe } from "../../queries/useAuth";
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
import { BackupsSection } from "./BackupsSection";
import { NotificationPreferences } from "./NotificationPreferences";
import { Badge, Button, ConfirmDialog, ErrorText, Field, formatDate, Switch } from "../shared/ui";

/**
 * Workspace settings, for system admins only (the route sends members to the roadmap). What
 * members use lives on the Profile page: their notification preferences, email change and tags.
 */
export function SettingsPage() {
  const me = useMe();
  const isAdmin = me.systemRole === "global_admin";
  const mailEnabled = useMailEnabled();
  if (!isAdmin) return null;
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
            <Badge tone={isAdmin ? "indigo" : "zinc"}>{SYSTEM_ROLE_LABELS[me.systemRole]}</Badge>
          </dd>
        </dl>
      </section>
      <GeneralSection />
      {mailEnabled && <MailSection />}
      <NotificationPreferences mode="template" />
      <BackupsSection />
      <InvitationsSection />
      <UsersSection />
    </div>
  );
}

/** Settings > General: workspace-wide settings. */
export function GeneralSection() {
  const me = useMe();
  const isAdmin = me.systemRole === "global_admin";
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
            <option value="workspace_admin">Workspace Admin</option>
            <option value="global_admin">Global Admin</option>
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
                  <span className="shrink-0"><Badge>{SYSTEM_ROLE_LABELS[inv.systemRole]}</Badge></span>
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
                  <option value="workspace_admin">Workspace Admin</option>
                  <option value="global_admin">Global Admin</option>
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
