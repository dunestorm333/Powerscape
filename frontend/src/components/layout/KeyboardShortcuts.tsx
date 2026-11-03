import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CHORD_TIMEOUT_MS, createShortcutMatcher, type ShortcutAction } from "../../lib/shortcuts";
import { useUiStore } from "../../stores/uiStore";
import { Modal } from "../shared/ui";

const KEY = "rounded border border-zinc-600 bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200";

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={KEY}>{children}</kbd>;
}

/** One key of the go-mode hint: a keycap and its destination. */
function GoOption({ k, label }: { k: string; label: string }) {
  return (
    <span className="flex items-center gap-1 text-zinc-300">
      <Kbd>{k}</Kbd>
      {label}
    </span>
  );
}

/**
 * Global keyboard shortcuts (PROJECT_PLAN.md §9 Phase 6). One `keydown` listener on the document
 * routes actions from the shared matcher: focus search, open the new-project dialog, jump between
 * the four sections, and toggle this help dialog. While a `g` chord is armed it shows an on-screen
 * "go mode" hint. The matcher already ignores events while typing and any key with a modifier, so
 * it never fights the Ctrl+X search shortcut in SearchHud.
 */
export function KeyboardShortcuts() {
  const navigate = useNavigate();
  const setCreateProjectOpen = useUiStore((s) => s.setCreateProjectOpen);
  const reduced = useReducedMotion() ?? false;
  const [helpOpen, setHelpOpen] = useState(false);
  const [matcher] = useState(() => createShortcutMatcher());
  const [goMode, setGoMode] = useState(false);
  const goTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const armGoMode = () => {
    setGoMode(true);
    if (goTimer.current !== null) clearTimeout(goTimer.current);
    goTimer.current = setTimeout(() => setGoMode(false), CHORD_TIMEOUT_MS);
  };
  const disarmGoMode = () => {
    if (goTimer.current !== null) clearTimeout(goTimer.current);
    goTimer.current = null;
    setGoMode(false);
  };

  // Clear the go-mode timer on unmount.
  useEffect(() => () => {
    if (goTimer.current !== null) clearTimeout(goTimer.current);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { action, pending } = matcher.handle(e, e.target);

      if (pending) {
        armGoMode();
        return;
      }
      disarmGoMode();

      if (action === null) return;
      // Handled: stop the browser from acting on the key too (e.g. Firefox's quick-find on "/").
      e.preventDefault();
      switch (action) {
        case "search": {
          const input = document.querySelector<HTMLInputElement>("[data-search-input]");
          input?.focus();
          input?.select();
          break;
        }
        case "new-project":
          setCreateProjectOpen(true);
          break;
        case "help":
          setHelpOpen((open) => !open);
          break;
        case "roadmap":
          void navigate({ to: "/" });
          break;
        case "board":
          void navigate({ to: "/board" });
          break;
        case "team":
          void navigate({ to: "/team" });
          break;
        case "settings":
          void navigate({ to: "/settings" });
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [matcher, navigate, setCreateProjectOpen]);

  return (
    <>
      <Modal open={helpOpen} onOpenChange={setHelpOpen} title="Keyboard shortcuts">
        <dl className="divide-y divide-zinc-800">
          <Shortcut keys={<Kbd>/</Kbd>} label="Focus search" />
          <Shortcut keys={<Kbd>n</Kbd>} label="New project" />
          <Shortcut
            keys={
              <>
                <Kbd>g</Kbd> then <Kbd>r</Kbd>
              </>
            }
            label="Roadmap"
          />
          <Shortcut
            keys={
              <>
                <Kbd>g</Kbd> then <Kbd>b</Kbd>
              </>
            }
            label="Board"
          />
          <Shortcut
            keys={
              <>
                <Kbd>g</Kbd> then <Kbd>t</Kbd>
              </>
            }
            label="Team"
          />
          <Shortcut
            keys={
              <>
                <Kbd>g</Kbd> then <Kbd>s</Kbd>
              </>
            }
            label="Settings"
          />
          <Shortcut keys={<Kbd>?</Kbd>} label="Shortcuts help" />
          <Shortcut keys={<Kbd>Esc</Kbd>} label="Close" />
        </dl>
      </Modal>

      {/* Go mode: shown while a `g` chord waits for its second key. */}
      <AnimatePresence>
        {goMode && (
          <motion.div
            role="status"
            aria-label="Go mode: press r for Roadmap, b for Board, t for Team, s for Settings"
            className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: reduced ? 0 : 0.15 }}
          >
            <div className="flex items-center gap-3 rounded-full border border-zinc-700 bg-zinc-900/95 py-2 pl-3 pr-4 text-xs shadow-xl">
              <span className="flex items-center gap-1.5">
                <Kbd>g</Kbd>
                <span className="text-zinc-500">then</span>
              </span>
              <span className="h-4 w-px bg-zinc-700" aria-hidden />
              <span className="flex items-center gap-2.5">
                <GoOption k="r" label="Roadmap" />
                <GoOption k="b" label="Board" />
                <GoOption k="t" label="Team" />
                <GoOption k="s" label="Settings" />
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function Shortcut({ keys, label }: { keys: ReactNode; label: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <dt className="text-zinc-300">{label}</dt>
      <dd className="flex items-center gap-1 text-zinc-400">{keys}</dd>
    </div>
  );
}
