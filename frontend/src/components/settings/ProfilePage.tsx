import { useCallback, useEffect, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { PageIsland } from "../shared/PageIsland";
import { DEFAULT_ACCENT_COLOR, PASSWORD_MIN_LENGTH } from "@powerscape/shared";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { X } from "lucide-react";
import { errorMessage } from "../../api/client";
import {
  useCancelEmailChange,
  useChangePassword,
  useMe,
  useRequestEmailChange,
  useResendEmailChange,
  useUpdateProfile,
} from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { ESC_LOCAL } from "../shared/Menu";
import { SwatchPicker } from "../tags/TagPicker";
import { ApiKeysSection } from "./ApiKeysSection";
import { BackgroundSection } from "./BackgroundSection";
import { NotificationPreferences } from "./NotificationPreferences";
import { Button, ErrorText, Field, Switch } from "../shared/ui";

/**
 * The personal settings page opened by clicking the user's
 * badge in the header: the display name, the profile accent colour, which tints the user's avatar
 * here and in the header, the board background, the email address, the master switch for notification emails and the
 * user's notification preferences. Changes save straight to the account, like the theme (the
 * header's theme button). Below them, the user's API keys for the MCP server. Tags are managed
 * on Settings' Tags tab.
 */
export function ProfilePage() {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const setAccent = (accentColor: string) =>
    update.mutate({ accentColor }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) });
  const router = useRouter();
  const navigate = useNavigate();
  // Back to where the user came from — the router counts its own pushes, so a page opened directly
  // in a tab has nowhere behind it and the button goes to the roadmap instead of leaving the app.
  const close = useCallback(
    () => (router.history.canGoBack() ? router.history.back() : void navigate({ to: "/" })),
    [router, navigate],
  );

  // Escape closes the page like the ✕, unless the key belongs to something deeper: a control that
  // keeps Escape for itself ([data-esc-local]: menus, inline fields), an open dialog, or a handler
  // that already consumed it — the search HUD calls preventDefault when it shuts its results.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = (e.target as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
      if (el?.closest?.("[data-esc-local], [role='dialog'], [role='alertdialog']")) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  return (
    <PageIsland>
      <div className="mx-auto max-w-3xl space-y-6 p-6">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-lg font-semibold">Profile</h1>
          <button
            type="button"
            onClick={close}
            aria-label="Close profile"
            title="Close"
            className="shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X size={18} />
          </button>
        </div>
        <NameSection />
        <section className="card space-y-4">
          <div>
            <h2 className="font-semibold">Profile colour</h2>
            <p className="text-xs text-zinc-500">
              The colour of your avatar.
            </p>
          </div>
          <div className="flex items-start gap-4">
            {/* The preview mirrors the header badge: same wash and initial, just larger. */}
            <span
              data-accent-avatar
              style={{ "--avatar-accent": me.accentColor } as CSSProperties}
              className="flex size-14 shrink-0 items-center justify-center rounded-full border border-current/50 text-2xl font-semibold"
              aria-hidden
            >
              {me.displayName.slice(0, 1).toUpperCase()}
            </span>
            <div className="space-y-3">
              <SwatchPicker value={me.accentColor.toLowerCase()} onChange={setAccent} label="Profile colour" />
              {me.accentColor.toLowerCase() !== DEFAULT_ACCENT_COLOR && (
                <Button variant="ghost" disabled={update.isPending} onClick={() => setAccent(DEFAULT_ACCENT_COLOR)}>
                  Reset to default
                </Button>
              )}
            </div>
          </div>
        </section>
        <BackgroundSection />
        <EmailSection />
        <NotificationPreferences mode="user" />
        {me.hasPassword && <ChangePasswordSection />}
        <ApiKeysSection />
        <ExperimentalFeaturesSection />
      </div>
    </PageIsland>
  );
}

/** A feature not yet ready for release, which the Experimental features switch unlocks. */
interface ExperimentalFeature {
  name: string;
  description: string;
}

/** The features the switch unlocks today; with none, the switch is off and disabled. */
export const EXPERIMENTAL_FEATURES: readonly ExperimentalFeature[] = [
  {
    name: "Home dashboard",
    description: "a Home page (g d) with what needs you, how your projects are doing and what moved",
  },
];

/**
 * The opt-in to features that are not yet ready for release, saved straight to the account like the
 * accent colour. With nothing experimental to try the switch is disabled, but the account keeps its
 * setting for the next feature.
 */
export function ExperimentalFeaturesSection({ features = EXPERIMENTAL_FEATURES }: { features?: readonly ExperimentalFeature[] }) {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const none = features.length === 0;
  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">Experimental features</h2>
        <p className="text-xs text-zinc-500">
          Try features that aren't ready yet. They may change or be removed.
        </p>
      </div>
      <Switch
        label="Enable experimental features"
        checked={!none && me.experimentalFeatures}
        disabled={none || update.isPending}
        onChange={(experimentalFeatures) =>
          update.mutate({ experimentalFeatures }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) })
        }
      />
      {none ? (
        <p className="text-xs text-zinc-400">There are no experimental features to try right now.</p>
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-xs text-zinc-400">
          {features.map((f) => (
            <li key={f.name}>
              <span className="text-zinc-300">{f.name}</span>: {f.description}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The user's display name: what shows on their avatar and beside their identity in the app.
 * Unlike the one-tap accent colour and theme, changing it is an explicit save, since a half-typed
 * or empty name would read oddly in every mention, picker and activity line at once. The draft
 * tracks the account, and a successful save updates both through the profile's optimistic write.
 */
export function NameSection() {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const [name, setName] = useState(me.displayName);
  // Keep the draft in step with the saved name, including after the optimistic write lands.
  useEffect(() => setName(me.displayName), [me.displayName]);

  const trimmed = name.trim();
  const invalid = trimmed.length === 0;
  const dirty = trimmed !== me.displayName;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (invalid) return;
    update.mutate(
      { displayName: trimmed },
      {
        onSuccess: () => toast({ message: "Name saved." }),
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      },
    );
  }

  // Escape cancels the edit, like the app's inline fields, instead of closing the whole page.
  function onKeyDown(e: ReactKeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    setName(me.displayName);
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">Name</h2>
        <p className="text-xs text-zinc-500">
          Shows on your avatar and next to your name across the app.
        </p>
      </div>
      <form onSubmit={submit} onKeyDown={onKeyDown} {...ESC_LOCAL} className="space-y-4">
        <Field label="Display name">
          <input
            className="input"
            autoComplete="name"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={invalid}
          />
        </Field>
        {invalid && <p className="text-xs text-rose-300">The name can't be empty.</p>}
        <ErrorText error={update.error} />
        <Button type="submit" variant="primary" disabled={!dirty || invalid || update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </form>
    </section>
  );
}

/**
 * Change one's own password. The current password is verified first, and a wrong one
 * counts towards the same lockout as a wrong sign-in; the new one follows the registration rules.
 * On success this device stays signed in and every other one is signed out. Not shown to accounts
 * that sign in without a password (SSO-only).
 */
function ChangePasswordSection() {
  const change = useChangePassword();
  const toast = useUiStore((s) => s.toast);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && confirm !== next;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mismatch) return;
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent("");
          setNext("");
          setConfirm("");
          toast({ message: "Password changed. Your other devices were signed out." });
        },
      },
    );
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">Change password</h2>
        <p className="text-xs text-zinc-500">Enter your current password and a new one. Your other devices will be signed out.</p>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Current password">
          <input
            type="password"
            className="input"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <Field label="New password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
          <input
            type="password"
            className="input"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <Field label="Confirm new password">
          <input
            type="password"
            className="input"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={mismatch}
          />
        </Field>
        {mismatch && <p className="text-xs text-rose-300">Passwords don't match.</p>}
        <ErrorText error={change.error} />
        <Button type="submit" variant="primary" disabled={change.isPending || mismatch || !current || !next}>
          {change.isPending ? "Changing…" : "Change password"}
        </Button>
      </form>
    </section>
  );
}

/**
 * The account's address and the way to change it. A change is only requested here: a link is
 * emailed to the new address and the account keeps the old one until it is opened. The current
 * password is asked for unless the account has none; with no mail server the form is off, since
 * the new address could not be verified.
 */
export function EmailSection() {
  const me = useMe();
  const request = useRequestEmailChange();
  const resend = useResendEmailChange();
  const cancel = useCancelEmailChange();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const pending = me.pendingEmailChange;
  const disabled = !me.mailConfigured;

  function submit(e: FormEvent) {
    e.preventDefault();
    request.mutate(
      { newEmail: newEmail.trim(), ...(me.hasPassword ? { currentPassword: password } : {}) },
      {
        onSuccess: (result) => {
          setNewEmail("");
          setPassword("");
          toast({ message: `Confirmation link sent to ${result.newEmail}.` });
        },
      },
    );
  }

  return (
    <section id="email" className="card scroll-mt-6 space-y-4">
      <div>
        <h2 className="font-semibold">Email</h2>
        <p className="text-xs text-zinc-500">
          Your address is currently <span className="break-anywhere text-zinc-300">{me.email}</span>. Changing it requires accepting an
          activation email sent to your new address, your account will still use your old address until then.
        </p>
      </div>
      {pending && (
        <div role="status" className="space-y-2 rounded-lg border border-indigo-900 bg-indigo-950/40 p-3">
          <p className="text-indigo-200">
            Waiting for <span className="break-anywhere font-medium">{pending.newEmail}</span> to be confirmed. The link expires{" "}
            {new Date(pending.expiresAt).toLocaleString()}; until then your address remains {me.email}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={resend.isPending || disabled}
              onClick={() => resend.mutate(undefined, { onSuccess: () => toast({ message: `Link sent again to ${pending.newEmail}.` }), onError })}
            >
              {resend.isPending ? "Sending…" : "Resend link"}
            </Button>
            <Button variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(undefined, { onError })}>
              Cancel change
            </Button>
          </div>
        </div>
      )}
      {disabled && <p className="text-xs text-zinc-500">Email isn't set up for this workspace, so a new address can't be verified.</p>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="New email address">
          <input
            type="email"
            className="input"
            autoComplete="email"
            required
            disabled={disabled}
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
          />
        </Field>
        {me.hasPassword && (
          <Field label="Current password" hint="Confirms it's you.">
            <input
              type="password"
              className="input"
              autoComplete="current-password"
              required
              disabled={disabled}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        <ErrorText error={request.error} />
        <Button type="submit" variant="primary" disabled={disabled || request.isPending || !newEmail.trim() || (me.hasPassword && !password)}>
          {request.isPending ? "Sending…" : "Change email"}
        </Button>
      </form>
    </section>
  );
}
