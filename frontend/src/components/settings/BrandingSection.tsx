import { APP_NAME_MAX_LENGTH, DEFAULT_APP_NAME, type LogoVariant } from "@powerscape/shared";
import { ImageUp, RotateCcw } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { crossFade } from "../../lib/animations";
import { useBranding, useRemoveLogo, useUpdateAppName, useUploadLogo } from "../../queries/useAppConfig";
import { useUiStore } from "../../stores/uiStore";
import { Button, Field } from "../shared/ui";

const LOGO_TYPES = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";

/**
 * Settings > Global > Branding (the Global Admin only): a custom name in place of Powerscape, and
 * a logo in place of the icon. The logo is shown on dark headers and as the favicon; an optional
 * second one is shown on light headers (the light theme, or a light project colour).
 */
export function BrandingSection() {
  const branding = useBranding();
  return (
    <section id="branding" className="card scroll-mt-6 space-y-4">
      <div>
        <h2 className="font-semibold">Branding</h2>
        <p className="text-xs text-zinc-500">
          Changes the name and logo everyone sees, including on the sign-in pages, in emails and in the browser tab.
        </p>
      </div>
      <AppNameForm key={branding.appName ?? ""} current={branding.appName} />
      <div className="grid gap-3 sm:grid-cols-2">
        <LogoSlot
          variant="main"
          label="Logo"
          hint="Shown on dark headers and as the browser tab's icon."
          url={branding.logoUrl}
          background="#09090b"
          fallback="/app-icon.png"
        />
        <LogoSlot
          variant="light"
          label="Logo for light headers"
          hint={branding.logoUrl ? "Optional. Without it, the main logo is used." : "Optional. Shown in the light theme."}
          url={branding.logoLightUrl}
          inherited={branding.logoUrl}
          background="#ffffff"
          fallback="/app-icon-light.png"
        />
      </div>
      <p className="text-xs text-zinc-500">PNG, JPEG, GIF, WebP or SVG, up to 1 MB. A square or wide image with a transparent background works best.</p>
    </section>
  );
}

function AppNameForm({ current }: { current: string | null }) {
  const [name, setName] = useState(current ?? "");
  const update = useUpdateAppName();
  const toast = useUiStore((s) => s.toast);
  const next = name.trim() || null;
  const changed = next !== current;
  const save = (value: string | null) =>
    update.mutate(value, {
      onSuccess: () => toast({ message: value ? `The app is now called ${value}.` : `The app is called ${DEFAULT_APP_NAME} again.`, tone: "info" }),
      onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
    });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (changed) save(next);
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <div className="min-w-56 flex-1">
        <Field label="App name" hint={`Leave it blank to use ${DEFAULT_APP_NAME}.`}>
          <input
            className="input"
            value={name}
            maxLength={APP_NAME_MAX_LENGTH}
            placeholder={DEFAULT_APP_NAME}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      </div>
      {/* Lines the buttons up with the input, above the field's hint. */}
      <div className="mb-5 flex gap-2">
        <Button type="submit" variant="primary" disabled={!changed || update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
        {current && (
          <Button title={`Go back to ${DEFAULT_APP_NAME}`} disabled={update.isPending} onClick={() => save(null)}>
            <RotateCcw size={14} /> Reset
          </Button>
        )}
      </div>
    </form>
  );
}

function LogoSlot({
  variant,
  label,
  hint,
  url,
  inherited = null,
  background,
  fallback,
}: {
  variant: LogoVariant;
  label: string;
  hint: string;
  url: string | null;
  /** What the slot shows while empty, if not the default icon (the light slot shows the main logo). */
  inherited?: string | null;
  background: string;
  fallback: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadLogo();
  const remove = useRemoveLogo();
  const toast = useUiStore((s) => s.toast);
  const busy = upload.isPending || remove.isPending;
  const shown = url ?? inherited ?? fallback;
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-zinc-800 p-3">
      <div className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-zinc-500">{hint}</span>
      </div>
      {/* The preview sits on the background it is used on, whatever this page's theme. */}
      <div className="flex h-20 items-center justify-center overflow-hidden rounded-md border border-zinc-800" style={{ background }}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.img
            key={shown}
            src={shown}
            alt={url ? `${label} preview` : `${label}: the default`}
            className={`max-h-14 max-w-[85%] object-contain ${url ? "" : "opacity-60"}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: url ? 1 : 0.6, transition: crossFade }}
            exit={{ opacity: 0, transition: crossFade }}
          />
        </AnimatePresence>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          accept={LOGO_TYPES}
          className="hidden"
          aria-label={`Upload ${label.toLowerCase()}`}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) upload.mutate({ variant, file }, { onError });
          }}
        />
        <Button disabled={busy} onClick={() => input.current?.click()}>
          <ImageUp size={14} /> {upload.isPending ? "Uploading…" : url ? "Replace" : "Upload"}
        </Button>
        {url && (
          <Button variant="ghost" disabled={busy} onClick={() => remove.mutate(variant, { onError })}>
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}
