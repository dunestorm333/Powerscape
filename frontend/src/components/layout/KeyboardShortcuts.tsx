import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Archive, GanttChart, House, Inbox, KanbanSquare, LayoutDashboard, Settings, Users, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { newTaskRequestAtCursor, trackCursor } from "../../lib/newTaskTarget";
import { CHORD_TIMEOUT_MS, createShortcutMatcher } from "../../lib/shortcuts";
import { useMe } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";
import { Modal } from "../shared/ui";

const KEY = "rounded border border-zinc-600 bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200";

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={KEY}>{children}</kbd>;
}

interface Destination {
  /** The key pressed after `g`. */
  k: string;
  label: string;
  icon: LucideIcon;
}

/** Every page the `g` chord can reach; both the go-mode hint and the help dialog list these. */
const DESTINATIONS: Destination[] = [
  { k: "d", label: "Home", icon: House },
  { k: "r", label: "Roadmap", icon: GanttChart },
  { k: "p", label: "Personal Board", icon: KanbanSquare },
  { k: "t", label: "Team Board", icon: LayoutDashboard },
  { k: "l", label: "Backlog", icon: Inbox },
  { k: "m", label: "Team", icon: Users },
  { k: "a", label: "Archived", icon: Archive },
  { k: "s", label: "Settings", icon: Settings },
];

const goAriaLabel = (destinations: Destination[]) => `Go mode: press ${destinations.map((d) => `${d.k} for ${d.label}`).join(", ")}`;

/**
 * Global keyboard shortcuts. One `keydown` listener on the document
 * routes actions from the shared matcher: focus search, open the new-project dialog, jump between
 * the sidebar pages, and toggle this help dialog. While a `g` chord is armed it shows an on-screen
 * "go mode" hint for five seconds, styled like the task dock and swapping places with it (the dock
 * slides off screen while the hint is up). The matcher already ignores events while typing and any
 * key with a modifier; the search hotkeys (Ctrl+F and "/") are handled by SearchHud itself, since
 * which key was pressed decides the scope a search starts in.
 */
export function KeyboardShortcuts() {
  const navigate = useNavigate();
  // Home is experimental: without the user's opt-in, g d does nothing and the lists leave it out.
  const homeEnabled = useMe().experimentalFeatures;
  const destinations = homeEnabled ? DESTINATIONS : DESTINATIONS.filter((d) => d.k !== "d");
  const setCreateProjectOpen = useUiStore((s) => s.setCreateProjectOpen);
  const requestNewTask = useUiStore((s) => s.requestNewTask);
  useEffect(() => trackCursor(), []);
  const goMode = useUiStore((s) => s.goMode);
  const setGoMode = useUiStore((s) => s.setGoMode);
  const reduced = useReducedMotion() ?? false;
  const [helpOpen, setHelpOpen] = useState(false);
  const [matcher] = useState(() => createShortcutMatcher());
  const goTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const armGoMode = () => {
    setGoMode(true);
    if (goTimer.current !== null) clearTimeout(goTimer.current);
    // The hint stays up (and the chord stays armed) for the full window.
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

      if (action === null || (action === "home" && !homeEnabled)) return;
      // Handled: stop the browser from acting on the key too (e.g. the quick-find on plain keys).
      e.preventDefault();
      switch (action) {
        case "new-project": {
          // On a board, n adds a task to the focused column (or the first one); elsewhere it starts a project.
          const request = newTaskRequestAtCursor();
          if (request) requestNewTask(request);
          else setCreateProjectOpen(true);
          break;
        }
        case "help":
          setHelpOpen((open) => !open);
          break;
        case "home":
          void navigate({ to: "/dashboard" });
          break;
        case "roadmap":
          void navigate({ to: "/" });
          break;
        case "board":
          void navigate({ to: "/board" });
          break;
        case "backlog":
          void navigate({ to: "/backlog" });
          break;
        case "team-board":
          void navigate({ to: "/team-board" });
          break;
        case "team":
          void navigate({ to: "/team" });
          break;
        case "archived":
          void navigate({ to: "/archived" });
          break;
        case "settings":
          void navigate({ to: "/settings" });
          break;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- armGoMode/disarmGoMode only touch a ref and the stable store setter.
  }, [matcher, navigate, setCreateProjectOpen, requestNewTask]);

  return (
    <>
      <Modal open={helpOpen} onOpenChange={setHelpOpen} title="Keyboard shortcuts">
        <dl className="divide-y divide-zinc-800">
          <Shortcut keys={<><Kbd>Ctrl</Kbd>+<Kbd>F</Kbd></>} label="Search (this view)" />
          <Shortcut keys={<Kbd>/</Kbd>} label="Search (All)" />
          <Shortcut keys={<Kbd>n</Kbd>} label="New task on a board, otherwise new project" />
          {destinations.map((d) => (
            <Shortcut
              key={d.k}
              keys={
                <>
                  <Kbd>g</Kbd> then <Kbd>{d.k}</Kbd>
                </>
              }
              label={d.label}
            />
          ))}
          <Shortcut keys={<Kbd>?</Kbd>} label="Shortcuts help" />
          <Shortcut keys={<Kbd>Esc</Kbd>} label="Close" />
        </dl>
      </Modal>

      {/* Go mode: the task dock slides off screen and this takes its place, in the dock's style. */}
      <AnimatePresence>
        {goMode && (
          <motion.div
            role="status"
            aria-label={goAriaLabel(destinations)}
            className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-3"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={
              reduced
                ? { opacity: 1 }
                : { opacity: 1, y: 0, transition: { duration: 0.2, ease: "easeOut", delay: 0.15 } }
            }
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 16, transition: { duration: 0.2, ease: "easeIn" } }}
            transition={{ duration: reduced ? 0 : 0.2 }}
          >
            <div className="flex max-w-full flex-wrap items-stretch justify-center gap-1.5 rounded-2xl border border-zinc-700 bg-zinc-900/95 p-1.5 shadow-lg shadow-black/40 backdrop-blur">
              <span className="flex flex-col items-center justify-center px-2 text-xs font-medium text-zinc-500">
                <Kbd>g</Kbd>
                <span className="mt-0.5 text-[11px]">then</span>
              </span>
              <div role="separator" aria-orientation="vertical" className="mx-0.5 w-px self-stretch bg-zinc-700" />
              {destinations.map(({ k, label, icon: Icon }) => (
                <span
                  key={k}
                  className="flex flex-col items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800/60 px-3 py-1.5 text-xs font-medium text-zinc-200"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Icon size={13} aria-hidden />
                    {label}
                  </span>
                  <span className="mt-0.5">
                    <Kbd>{k}</Kbd>
                  </span>
                </span>
              ))}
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
