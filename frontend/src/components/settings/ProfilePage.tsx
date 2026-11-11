import { useCallback, useEffect, type CSSProperties } from "react";
import { DEFAULT_ACCENT_COLOR } from "@powerscape/shared";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { X } from "lucide-react";
import { errorMessage } from "../../api/client";
import { useMe, useUpdateProfile } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { SwatchPicker } from "../tags/TagPicker";
import { Button } from "../shared/ui";

/**
 * The personal settings page (§ Profile, PROJECT_PLAN.md Phase 6.9), opened by clicking the user's
 * badge in the header. One setting for now: the profile accent colour, which tints the user's
 * avatar here and in the header. Changes save straight to the account, like the theme.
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
      <section className="card space-y-4">
        <div>
          <h2 className="font-semibold">Profile colour</h2>
          <p className="text-xs text-zinc-500">
            Saved to your account. Your avatar — here, in the header and wherever else it shows — takes this colour.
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
    </div>
  );
}
