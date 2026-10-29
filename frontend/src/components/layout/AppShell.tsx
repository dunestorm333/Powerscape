import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { GanttChart, LogOut, Settings } from "lucide-react";
import { useMe, useLogout } from "../../queries/useAuth";
import { NotificationBell } from "../notifications/NotificationBell";
import { CreateProjectDialog } from "../projects/CreateProjectDialog";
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
