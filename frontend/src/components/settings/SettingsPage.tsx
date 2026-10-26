import type { SystemRole, ThemePreference } from "@powerscape/shared";
import { Check, Copy, MailPlus, Monitor, Moon, Sun, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { barSpring } from "../../lib/animations";
import { useMe, useUpdateProfile } from "../../queries/useAuth";
import { useCreateInvitation, useInvitations, useRevokeInvitation, useUpdateUser, useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { Badge, Button, ErrorText, Field, formatDate } from "../shared/ui";

export function SettingsPage() {
  const me = useMe();
  const isAdmin = me.systemRole === "admin";
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <h1 className="text-lg font-semibold">Settings</h1>
      <section className="card">
        <h2 className="mb-3 font-semibold">Your account</h2>
        <dl className="grid grid-cols-[120px_1fr] gap-y-2">
          <dt className="text-zinc-500">Name</dt>
          <dd>{me.displayName}</dd>
          <dt className="text-zinc-500">Email</dt>
          <dd>{me.email}</dd>
          <dt className="text-zinc-500">Role</dt>
          <dd>
            <Badge tone={isAdmin ? "indigo" : "zinc"}>{me.systemRole}</Badge>
          </dd>
        </dl>
      </section>
      <AppearanceSection />
      {isAdmin && <InvitationsSection />}
      {isAdmin && <UsersSection />}
    </div>
  );
}

const THEME_OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Device", icon: Monitor },
];

function AppearanceSection() {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="font-semibold">Appearance</h2>
        <p className="text-xs text-zinc-500">
          Saved to your account. Device follows your operating system's light or dark setting.
        </p>
      </div>
      <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-1">
        {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
          const selected = me.themePreference === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() =>
                update.mutate(
                  { themePreference: value },
                  { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) },
                )
              }
              className={`relative flex items-center gap-2 rounded-md px-4 py-1.5 font-medium transition-colors ${selected ? "text-zinc-50" : "text-zinc-400 hover:text-zinc-200"}`}
            >
              {selected && (
                <motion.span layoutId="theme-pill" className="absolute inset-0 rounded-md bg-zinc-700/70" transition={barSpring} />
              )}
              <Icon size={15} className="relative" />
              <span className="relative">{label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function InvitationsSection() {
  const { data: invitations = [] } = useInvitations(true);
  const create = useCreateInvitation();
  const revoke = useRevokeInvitation();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<SystemRole>("member");
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      { email, systemRole: role },
      {
        onSuccess: (result) => {
          setLink({ email: result.invitation.email, url: result.inviteUrl });
          setCopied(false);
          setEmail("");
        },
      },
    );
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">Invite people</h2>
        <p className="text-xs text-zinc-500">Invitation links are valid for 7 days. Send the link to the person yourself.</p>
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
          <MailPlus size={14} /> Create invitation
        </Button>
      </form>
      <ErrorText error={create.error} />
      {link && (
        <div className="rounded-lg border border-indigo-900 bg-indigo-950/40 p-3">
          <p className="mb-2 text-indigo-200">Invitation link for {link.email} (shown once):</p>
          <div className="flex gap-2">
            <input readOnly className="input font-mono text-xs" value={link.url} onFocus={(e) => e.target.select()} />
            <Button
              onClick={() => {
                void navigator.clipboard.writeText(link.url).then(() => setCopied(true));
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
      {invitations.length > 0 && (
        <div>
          <h3 className="label">Pending</h3>
          <ul className="divide-y divide-zinc-800">
            {invitations.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between py-2">
                <span>
                  {inv.email} <Badge>{inv.systemRole}</Badge>
                  <span className="ml-2 text-xs text-zinc-500">expires {formatDate(inv.expiresAt.slice(0, 10))}</span>
                </span>
                <Button variant="ghost" aria-label={`Revoke invitation for ${inv.email}`} onClick={() => revoke.mutate(inv.id)}>
                  <Trash2 size={14} />
                </Button>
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
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });

  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">People</h2>
      <ul className="divide-y divide-zinc-800">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className={u.isActive ? "" : "opacity-50"}>
              <div className="font-medium">
                {u.displayName} {!u.isActive && <Badge tone="rose">Deactivated</Badge>}
              </div>
              <div className="text-xs text-zinc-500">{u.email}</div>
            </div>
            {u.id === me.id ? (
              <Badge tone="indigo">You</Badge>
            ) : (
              <div className="flex items-center gap-2">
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
    </section>
  );
}
