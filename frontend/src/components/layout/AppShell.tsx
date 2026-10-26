import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { GanttChart, LogOut, Plus, Settings } from "lucide-react";
import { useMe, useLogout } from "../../queries/useAuth";
import { useProjects } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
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
  const { data } = useProjects();
  const logout = useLogout();
  const navigate = useNavigate();
  const setCreateOpen = useUiStore((s) => s.setCreateProjectOpen);

  return (
    <nav aria-label="Main" className="flex w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950">
      <div className="flex items-center gap-2.5 px-4 py-4">
        <img src="/favicon.svg" alt="" className="size-7" />
        <span className="text-base font-semibold tracking-tight">Powerscape</span>
      </div>

      <div className="space-y-0.5 px-2">
        <Link to="/" className={navLink} activeProps={{ className: navActive }} activeOptions={{ exact: true }}>
          <GanttChart size={16} /> Roadmap
        </Link>
        <Link to="/settings" className={navLink} activeProps={{ className: navActive }}>
          <Settings size={16} /> Settings
        </Link>
      </div>

      <div className="mt-6 flex items-center justify-between px-4 pb-1">
        <span className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Projects</span>
        <button
          type="button"
          aria-label="New project"
          onClick={() => setCreateOpen(true)}
          className="rounded p-1 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-100"
        >
          <Plus size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
        {data?.projects.map((p) => (
          <Link
            key={p.id}
            to="/projects/$projectId"
            params={{ projectId: String(p.id) }}
            className={navLink}
            activeProps={{ className: navActive }}
          >
            <span className="size-2 shrink-0 rounded-full" style={{ background: p.colorTag }} />
            <span className="truncate">{p.name}</span>
          </Link>
        ))}
        {data && data.projects.length === 0 && <p className="px-2.5 py-1.5 text-xs text-zinc-600">No projects yet</p>}
      </div>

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
