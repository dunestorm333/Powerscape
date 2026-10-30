import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { GanttChart, LogOut, Pin, Settings } from "lucide-react";
import { useMe, useLogout } from "../../queries/useAuth";
import { usePinnedTasks } from "../../queries/usePhases";
import { NotificationBell } from "../notifications/NotificationBell";
import { CreateProjectDialog } from "../projects/CreateProjectDialog";
import { DueBadge } from "../projects/TaskBadges";
import { Toaster } from "../shared/ui";

const navLink =
  "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100";
const navActive = "bg-zinc-900 text-zinc-100";

export function AppShell() {
  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-auto">
        <Outlet />
      </main>
      <CreateProjectDialog />
      <Toaster />
    </div>
  );
}

/** The user's tasks in Do, across all projects, soonest due first; a click opens the task in its project. */
function PinnedList() {
  const { data: pinned = [] } = usePinnedTasks();
  return (
    <section aria-labelledby="pinned-heading" className="max-h-[40%] min-h-0 shrink-0 overflow-y-auto px-2 pb-3">
      <h2 id="pinned-heading" className="flex items-center gap-1.5 px-2.5 pb-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        <Pin size={12} aria-hidden /> Pinned
      </h2>
      {pinned.length === 0 ? (
        <p className="px-2.5 text-xs text-zinc-500">Tasks you move into Do show up here.</p>
      ) : (
        <ul className="space-y-0.5">
          {pinned.map((t) => (
            <li key={t.id}>
              <Link
                to="/projects/$projectId/tasks/$taskId"
                params={{ projectId: String(t.projectId), taskId: String(t.id) }}
                className="block rounded-md px-2.5 py-1.5 hover:bg-zinc-900"
              >
                <span className="block truncate text-sm text-zinc-100">{t.title}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-500">
                  <span className="min-w-0 truncate">{t.projectName}</span>
                  <DueBadge task={t} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Sidebar() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <nav aria-label="Main" className="flex w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950">
      <div className="flex items-center gap-2.5 px-4 py-4">
        <img src="/favicon.svg" alt="" className="size-7" />
        <span className="min-w-0 flex-1 text-base font-semibold tracking-tight">Powerscape</span>
        <NotificationBell />
      </div>

      <PinnedList />

      <div className="space-y-0.5 px-2">
        <Link to="/" className={navLink} activeProps={{ className: navActive }} activeOptions={{ exact: true }}>
          <GanttChart size={16} /> Roadmap
        </Link>
        <Link to="/settings" className={navLink} activeProps={{ className: navActive }}>
          <Settings size={16} /> Settings
        </Link>
      </div>

      {/* Reserved for a team / roadmap switcher; projects are opened from the roadmap itself. */}
      <div className="min-h-0 flex-1" />

      <div className="flex items-center gap-2 border-t border-zinc-800 p-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-xs font-semibold text-indigo-200">
          {me.displayName.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{me.displayName}</div>
          <div className="truncate text-xs text-zinc-500">{me.email}</div>
        </div>
        <button
          type="button"
          aria-label="Sign out"
          title="Sign out"
          onClick={() => logout.mutate(undefined, { onSuccess: () => void navigate({ to: "/login" }) })}
          className="rounded p-1.5 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-100"
        >
          <LogOut size={15} />
        </button>
      </div>
    </nav>
  );
}
