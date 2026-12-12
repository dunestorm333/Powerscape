import { BACKGROUND_TYPES } from "@powerscape/shared";
import { ImageUp } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef } from "react";
import { errorMessage } from "../../api/client";
import { crossFade } from "../../lib/animations";
import { useMe, useRemoveBackground, useUpdateProfile, useUploadBackground } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { Button, Switch } from "../shared/ui";

/**
 * The Profile page's background: an image of the user's own shown behind the whole app, with the
 * panels frosted over it. It can be switched off without removing it. It is personal: nobody else
 * sees it.
 */
export function BackgroundSection() {
  const me = useMe();
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadBackground();
  const remove = useRemoveBackground();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const busy = upload.isPending || remove.isPending;
  const url = me.backgroundUrl;
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">Board background</h2>
        <p className="text-xs text-zinc-500">An image behind the app. Only you see it.</p>
      </div>
      {/* Hides the image without removing it, so it can come back without uploading it again. */}
      <Switch
        label="Show background"
        checked={me.backgroundEnabled}
        disabled={!url || update.isPending}
        onChange={(backgroundEnabled) => update.mutate({ backgroundEnabled }, { onError })}
      />
      <div className="relative flex aspect-[16/7] items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
        <AnimatePresence initial={false}>
          {url ? (
            <motion.div
              key={url}
              className="absolute inset-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: crossFade }}
              exit={{ opacity: 0, transition: crossFade }}
            >
              <img src={url} alt="Your board background" className="size-full object-cover" />
              {/* A frosted phase over it, as the boards show it. */}
              <div aria-hidden className="absolute inset-y-4 left-4 w-1/4 rounded-lg border border-zinc-800 bg-zinc-900/60 backdrop-blur-md" />
            </motion.div>
          ) : (
            <motion.span
              key="none"
              className="text-xs text-zinc-500"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: crossFade }}
              exit={{ opacity: 0, transition: crossFade }}
            >
              No background
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept={BACKGROUND_TYPES.join(",")}
          className="hidden"
          aria-label="Upload board background"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) upload.mutate(file, { onError });
          }}
        />
        <Button disabled={busy} onClick={() => input.current?.click()}>
          <ImageUp size={14} /> {upload.isPending ? "Uploading…" : url ? "Replace" : "Upload"}
        </Button>
        {url && (
          <Button variant="ghost" disabled={busy} onClick={() => remove.mutate(undefined, { onError })}>
            Remove
          </Button>
        )}
        <span className="text-xs text-zinc-500">PNG, JPEG, GIF or WebP, up to 5 MB. A wide image works best.</span>
      </div>
    </section>
  );
}
