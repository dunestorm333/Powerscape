import { PROJECT_STATUS_LABEL } from "@powerscape/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { crossFade } from "../../lib/animations";
import { useUiStore } from "../../stores/uiStore";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  // --on-accent lets a project-coloured context (the focus view) pick readable button text.
  primary: "bg-indigo-500 text-[color:var(--on-accent,#fff)] hover:bg-indigo-400 disabled:hover:bg-indigo-500",
  secondary: "border border-zinc-700 bg-zinc-800/60 text-zinc-100 hover:bg-zinc-800",
  ghost: "text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100",
  danger: "bg-rose-600/90 text-white hover:bg-rose-500",
};

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}

/**
 * An on/off switch: a real checkbox (role "switch") named by `label`, drawn as a small track. The
 * label is visually hidden when the surrounding layout already shows what the switch is for (a
 * table's column heading), so screen readers still hear it in full, e.g. "Overdue — email".
 */
export function Switch({
  label,
  checked,
  onChange,
  disabled = false,
  hideLabel = false,
  title,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  hideLabel?: boolean;
  title?: string;
}) {
  return (
    <label
      title={title}
      // `relative` keeps the sr-only checkbox inside the label: positioned against a far ancestor,
      // focusing it scrolled overflow-hidden containers (the project panel) out of place.
      className={`relative inline-flex items-center gap-2 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
    >
      <input
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden
        className="relative h-5 w-9 shrink-0 rounded-full bg-zinc-700 transition-colors peer-checked:bg-indigo-500 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-400 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-zinc-900 after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
      />
      <span className={hideLabel ? "sr-only" : "text-sm"}>{label}</span>
    </label>
  );
}

/**
 * An in-app confirmation, used where `window.confirm` isn't dependable (embedded browsers
 * suppress native dialogs, so the action silently never ran). `onConfirm` runs on the confirm
 * button; the caller closes the dialog (usually in `onCancel`/after the write).
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onCancel()} title={title} description={message}>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy} autoFocus>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

/**
 * Header toolbar chrome, shared by every view's header so they all look the same (the header rule
 * in AGENTS.md): controls sit in dark bordered pill groups (`PILL_GROUP`) whose items are quiet
 * rounded buttons (`PILL_ITEM`), separated by `h-4 w-px bg-zinc-700` dividers, with a view's
 * primary CTA as the group's filled `bg-indigo-500` item. `PILL_GROUP` carries no display, so
 * each site adds its own `flex` / `inline-flex` (the canvas pill collapses to a menu below its
 * container query breakpoint).
 */
export const PILL_GROUP = "items-center rounded-2xl border border-zinc-700 bg-zinc-950/60 p-1";
export const PILL_ITEM =
  "inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400";

/** The element that has focus, or null when it is the page body. */
function focusedElement(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
  fill = false,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
  /**
   * A large dialog that fits the viewport: from the md breakpoint it never scrolls as a whole, so
   * its content must be a `flex-1 min-h-0` element that scrolls its own parts.
   */
  fill?: boolean;
  /**
   * Where focus goes when the modal closes, when what opened it is gone (e.g. a menu item):
   * otherwise it would fall to the page body, outside any surrounding dialog.
   */
  returnFocus?: () => HTMLElement | null | undefined;
}) {
  const reduced = useReducedMotion() ?? false;
  // What had focus when the modal opened. Radix returns focus only to a Dialog.Trigger, and these
  // modals are opened by plain buttons, so without this focus fell to the page body on close. It is
  // taken as `open` turns true, before anything inside (an autoFocus button) takes focus.
  const [wasOpen, setWasOpen] = useState(open);
  const [opener, setOpener] = useState<HTMLElement | null>(() => (open ? focusedElement() : null));
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpener(focusedElement());
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild>
              <motion.div
                className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              />
            </Dialog.Overlay>
            <Dialog.Content
              asChild
              {...(description ? {} : { "aria-describedby": undefined })}
              // An open calendar or menu inside handles Esc itself (closing just it).
              onEscapeKeyDown={(e) => {
                if ((document.activeElement as HTMLElement | null)?.closest("[data-esc-local]")) e.preventDefault();
              }}
              onCloseAutoFocus={(e) => {
                const target = returnFocus?.() ?? (opener?.isConnected ? opener : null);
                if (target) {
                  e.preventDefault();
                  target.focus();
                }
              }}
            >
              <motion.div
                className={`fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] rounded-xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl ${fill ? "flex max-h-[92dvh] max-w-[min(58rem,calc(100vw-2rem))] flex-col overflow-y-auto md:overflow-hidden" : `max-h-[85vh] overflow-y-auto ${wide ? "max-w-[min(36rem,calc(100vw-2rem))]" : "max-w-[min(28rem,calc(100vw-2rem))]"}`}`}
                // Reduced motion: no travel or scale, just a short cross-fade.
                initial={reduced ? { opacity: 0, x: "-50%", y: "-50%" } : { opacity: 0, scale: 0.96, x: "-50%", y: "-48%" }}
                animate={{ opacity: 1, scale: 1, x: "-50%", y: "-50%" }}
                exit={reduced ? { opacity: 0, x: "-50%", y: "-50%" } : { opacity: 0, scale: 0.96, x: "-50%", y: "-48%" }}
                transition={reduced ? crossFade : { type: "spring", stiffness: 420, damping: 32 }}
              >
                <div className="mb-4 flex shrink-0 items-start justify-between gap-4">
                  <div>
                    <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
                    {description && (
                      <Dialog.Description className="mt-1 text-zinc-400">{description}</Dialog.Description>
                    )}
                  </div>
                  <Dialog.Close className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100" aria-label="Close">
                    <X size={16} />
                  </Dialog.Close>
                </div>
                {children}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}

/**
 * Put on a panel whose editable fields should stand out from its surface (the task sheet): every
 * enabled `.input` inside it gets a lighter surface. Disabled and read-only fields keep the panel's
 * usual look. Styled in index.css.
 */
export const RAISED_FIELDS = "raised-fields";

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md border border-rose-900/60 bg-rose-950/50 px-3 py-2 text-rose-200">
      {error instanceof Error ? error.message : String(error)}
    </p>
  );
}

export function Badge({ children, tone = "zinc" }: { children: ReactNode; tone?: "zinc" | "indigo" | "amber" | "emerald" | "rose" }) {
  const tones = {
    zinc: "bg-zinc-800 text-zinc-300 ring-zinc-500/30",
    indigo: "bg-indigo-500/15 text-indigo-300 ring-indigo-500/30",
    amber: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    emerald: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    rose: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  };
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${tones[tone]}`}>{children}</span>;
}

/**
 * The app's single toast region. It renders into `toastHost` while a modal sets one (the
 * project focus panel), so toasts stay reachable by keyboard and announced by screen readers
 * there; otherwise in place, in the app shell. A toast doesn't time out while it is hovered or
 * has focus, and choosing its action returns focus to where it came from.
 */
export function Toaster() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  const pause = useUiStore((s) => s.pauseToast);
  const resume = useUiStore((s) => s.resumeToast);
  const host = useUiStore((s) => s.toastHost);
  const releaseHolds = useUiStore((s) => s.releaseToastHolds);
  const returnFocus = useRef<HTMLElement | null>(null);

  // The region just moved (panel opened or closed, e.g. by Esc while a toast had focus): the
  // toasts remount without mouseleave/blur, so release their holds or they'd never time out.
  const firstHost = useRef(true);
  useEffect(() => {
    if (firstHost.current) {
      firstHost.current = false;
      return;
    }
    releaseHolds();
    returnFocus.current = null;
  }, [host, releaseHolds]);

  const region = (
    // data-toaster: dialogs treat clicks here (e.g. Undo) as inside, so they don't close.
    <div
      data-toaster
      role="region"
      aria-label="Notifications"
      className={`pointer-events-none ${host ? "absolute" : "fixed"} top-4 right-4 z-50 flex flex-col items-end gap-2`}
      onFocus={(e) => {
        const from = e.relatedTarget as HTMLElement | null;
        if (from && !e.currentTarget.contains(from)) returnFocus.current = from;
      }}
    >
      <div aria-live="polite" className="flex flex-col items-end gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            onMouseEnter={() => pause(t.id, "hover")}
            onMouseLeave={() => resume(t.id, "hover")}
            onFocus={() => pause(t.id, "focus")}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume(t.id, "focus");
            }}
            layout
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className={`pointer-events-auto flex items-center gap-3 rounded-lg border px-4 py-2.5 shadow-xl ${
              t.tone === "error" ? "border-rose-900 bg-rose-950 text-rose-100" : "border-zinc-700 bg-zinc-800 text-zinc-100"
            }`}
          >
            <span>{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="font-semibold text-indigo-300 hover:text-indigo-200"
                onClick={() => {
                  t.action!.onClick();
                  dismiss(t.id);
                  // The button is going away; hand focus back to where the user was.
                  const back = returnFocus.current;
                  if (back?.isConnected) back.focus();
                  returnFocus.current = null;
                }}
              >
                {t.action.label}
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
      </div>
    </div>
  );
  return host ? createPortal(region, host) : region;
}

// The labels live in shared, so the activity log's sentences use the same words.
export const STATUS_LABEL = PROJECT_STATUS_LABEL;

export const STATUS_TONE = {
  planning: "zinc",
  active: "indigo",
  completed: "emerald",
  archived: "zinc",
} as const;

export function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
