import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { PASSWORD_MIN_LENGTH } from "@powerscape/shared";
import { motion } from "motion/react";
import { useState, type FormEvent, type ReactNode } from "react";
import { endpoints } from "../../api/endpoints";
import { useLogin, useRegister } from "../../queries/useAuth";
import { Button, ErrorText, Field } from "../shared/ui";

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(ellipse_at_top,_var(--color-indigo-900)_0%,_transparent_55%)] p-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 26 }}
        className="w-full max-w-sm"
      >
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-8" />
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

export function LoginPage() {
  const login = useLogin();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  function submit(e: FormEvent) {
    e.preventDefault();
    login.mutate({ email, password }, { onSuccess: () => void navigate({ to: "/" }) });
  }

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back.">
      <form onSubmit={submit} className="space-y-4">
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
        <p className="text-center text-xs text-zinc-500">Powerscape is invite-only. Ask an admin for an invitation.</p>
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
          You've been invited as <span className="text-zinc-200">{invitation.data.email}</span>
          {invitation.data.systemRole === "admin" && " (admin)"}.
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
