import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { ApiError } from "../../api/client";
import { confirmEmailFailure } from "../../lib/emailChange";
import { useConfirmEmailChange } from "../../queries/useAuth";
import { AuthLayout } from "./AuthPages";

/**
 * What an email-change link opens: redeems the token for the signed-in user and says what
 * happened. Opened once on arrival (a link is single-use, so it is never retried automatically);
 * a signed-out visitor is sent to sign in and back here.
 */
export function ConfirmEmailPage({ token }: { token: string }) {
  const router = useRouter();
  const confirm = useConfirmEmailChange();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    confirm.mutate(token, {
      onError: (err) => {
        if (err instanceof ApiError && err.status === 401) {
          void router.navigate({ to: "/login", search: { next: `/confirm-email/${encodeURIComponent(token)}` } });
        }
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redeemed once per mount.
  }, []);

  const back = (
    <Link to="/profile" className="text-indigo-300 hover:text-indigo-200 hover:underline">
      Go to your profile
    </Link>
  );

  if (confirm.isSuccess) {
    return (
      <AuthLayout title="Email address changed" subtitle={`Your email is now ${confirm.data.email}. Your other devices have been signed out.`}>
        <p className="text-sm">{back}</p>
      </AuthLayout>
    );
  }
  if (confirm.isError) {
    const { title, message } = confirmEmailFailure(confirm.error);
    return (
      <AuthLayout title={title} subtitle={message}>
        <p className="text-sm">{back}</p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Confirming your new email address" subtitle="One moment…">
      {null}
    </AuthLayout>
  );
}
