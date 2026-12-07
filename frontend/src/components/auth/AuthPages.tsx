import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { PASSWORD_MIN_LENGTH } from "@powerscape/shared";
import { motion } from "motion/react";
import { useState, type FormEvent, type ReactNode } from "react";
import { endpoints } from "../../api/endpoints";
import { showForgotPassword } from "../../lib/mailForms";
import { useLogin, useRegister, useRequestPasswordReset, useResetPassword } from "../../queries/useAuth";
import { useMailEnabled } from "../../queries/useAppConfig";
import { Button, ErrorText, Field } from "../shared/ui";

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,_var(--color-indigo-900)_0%,_transparent_55%)] p-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 26 }}
        className="w-full max-w-sm"
      >
        <div data-auth-logo className="mb-6 flex items-center justify-center gap-2.5">
          {/* White outlines in the dark theme, black ones in the light theme (see index.css). */}
          <img src="/app-icon.png" alt="" data-app-icon="on-dark" className="size-8" />
          <img src="/app-icon-light.png" alt="" data-app-icon="on-light" className="size-8" />
          <span className="text-xl font-semibold tracking-tight">Powerscape</span>
        </div>
        <div className="card bg-zinc-900/80 shadow-2xl backdrop-blur">
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="mt-1 mb-5 text-zinc-400">{subtitle}</p>
          {children}
        </div>
      </motion.div>
    </div>
  );
}

export function LoginPage({ justReset, next }: { justReset?: boolean; next?: string }) {
  const login = useLogin();
  const navigate = useNavigate();
  const router = useRouter();
  const mailEnabled = useMailEnabled();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    login.mutate({ email, password }, { onSuccess: () => (next ? router.history.push(next) : void navigate({ to: "/" })) });
  }

  return (
    <AuthLayout title="Sign in" subtitle={justReset ? "Your password was reset. Sign in with the new one." : "Welcome back."}>
      <form onSubmit={submit} className="space-y-4">
        {justReset && (
          <p className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200">
            Password changed. Sign in with your new one.
          </p>
        )}
        <Field label="Email">
          <input type="email" className="input" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <input
            type="password"
            className="input"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorText error={login.error} />
        <Button type="submit" variant="primary" className="w-full py-2" disabled={login.isPending}>
          {login.isPending ? "Signing in…" : "Sign in"}
        </Button>
        {showForgotPassword(mailEnabled) && (
          <p className="text-center text-sm">
            <Link to="/forgot-password" className="text-indigo-300 hover:text-indigo-200 hover:underline">
              Forgot password?
            </Link>
          </p>
        )}
        <p className="text-center text-xs text-zinc-500">Powerscape is invite-only. Ask an admin for an invitation.</p>
      </form>
    </AuthLayout>
  );
}

/** The "Forgot password?" form: type an address, get the same answer whatever it holds. */
export function ForgotPasswordPage() {
  const request = useRequestPasswordReset();
  const [email, setEmail] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    request.mutate({ email });
  }

  if (request.isSuccess) {
    return (
      <AuthLayout title="Check your email" subtitle="We've sent a link if that address has an account.">
        <p className="mb-4 text-sm text-zinc-400">
          The link lets you choose a new password and stops working after an hour, or as soon as it is used. If you didn't ask for
          this, you can ignore the email.
        </p>
        <Link to="/login" className="block w-full rounded-lg bg-indigo-500 py-2 text-center font-medium text-white hover:bg-indigo-400">
          Back to sign in
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Reset your password" subtitle="We'll email you a link to choose a new one.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <input type="email" className="input" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <ErrorText error={request.error} />
        <Button type="submit" variant="primary" className="w-full py-2" disabled={request.isPending}>
          {request.isPending ? "Sending…" : "Send reset link"}
        </Button>
        <p className="text-center text-sm">
          <Link to="/login" className="text-zinc-400 hover:text-zinc-200 hover:underline">Back to sign in</Link>
        </p>
      </form>
    </AuthLayout>
  );
}

/** The page a reset link opens: a new password, with the rules of registration. */
export function ResetPasswordPage({ token }: { token: string }) {
  const navigate = useNavigate();
  const reset = useResetPassword();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && confirm !== password;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mismatch) return;
    reset.mutate({ token, password }, { onSuccess: () => void navigate({ to: "/login", search: { justReset: "1" } }) });
  }

  if (reset.isSuccess) {
    // Redirected already; this only shows for a frame.
    return <AuthLayout title="Password reset" subtitle="Signing you back to the login page…">{null}</AuthLayout>;
  }

  return (
    <AuthLayout title="Choose a new password" subtitle="Pick a new password for your account.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
          <input
            type="password"
            className="input"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
        <ErrorText error={reset.error} />
        <Button type="submit" variant="primary" className="w-full py-2" disabled={reset.isPending || mismatch}>
          {reset.isPending ? "Saving…" : "Set new password"}
        </Button>
      </form>
    </AuthLayout>
  );
}

export function AcceptInvitePage({ token }: { token: string }) {
  const navigate = useNavigate();
  const register = useRegister();
  const invitation = useQuery({ queryKey: ["invitation", token], queryFn: () => endpoints.lookupInvitation(token), retry: false });
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && confirm !== password;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mismatch) return;
    register.mutate({ token, displayName, password }, { onSuccess: () => void navigate({ to: "/" }) });
  }

  if (invitation.isLoading) return <AuthLayout title="Checking invitation…" subtitle="One moment." >{null}</AuthLayout>;
  if (invitation.error || !invitation.data) {
    return (
      <AuthLayout title="Invitation not valid" subtitle="This link is invalid, has expired, or was already used.">
        <Button variant="primary" className="w-full" onClick={() => void navigate({ to: "/login" })}>
          Go to sign in
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle={
        <>
          You've been invited as <span className="text-zinc-200 wrap-anywhere">{invitation.data.email}</span>
          {invitation.data.workspaces.length > 0 && (
            <>
              {" "}to{" "}
              {invitation.data.workspaces.map((w, i) => (
                <span key={i}>
                  {i > 0 && ", "}
                  <span className="text-zinc-200 wrap-anywhere">{w.workspaceName}</span>
                  {w.role === "admin" && " (admin)"}
                </span>
              ))}
            </>
          )}
          .
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Your name">
          <input className="input" autoComplete="name" required autoFocus value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
          <input
            type="password"
            className="input"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Confirm password">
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
        <ErrorText error={register.error} />
        <Button type="submit" variant="primary" className="w-full py-2" disabled={register.isPending || mismatch}>
          {register.isPending ? "Creating account…" : "Create account"}
        </Button>
      </form>
    </AuthLayout>
  );
}
