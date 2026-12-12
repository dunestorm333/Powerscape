import type { TeamOverviewUserDTO } from "@powerscape/shared";
import { PageIsland } from "../shared/PageIsland";
import { projectColor } from "../../lib/projectColor";
import { useTeamOverview } from "../../queries/useOverview";
import { useHasNoWorkspace } from "../../queries/useWorkspaces";
import { ErrorText } from "../shared/ui";
import { NoWorkspaceState } from "../workspaces/NoWorkspaceState";

/** The Team Overview at /team: each user's open / done / overdue counts and open tasks per project. */
export function TeamOverviewPage() {
  if (useHasNoWorkspace()) return <NoWorkspaceState page="team overview" />;
  return <TeamOverview />;
}

function TeamOverview() {
  const { data, isPending, error } = useTeamOverview();
  return (
    <PageIsland>
      <div className="mx-auto max-w-4xl p-6">
        <h1 className="text-lg font-semibold text-zinc-100">Team overview</h1>
        <p className="mt-1 text-sm text-zinc-500">Each person's open, done and overdue tasks, and where their open tasks are.</p>
        <div className="mt-5" aria-live="polite">
          {isPending ? (
            <p className="text-sm text-zinc-500">Loading team workload...</p>
          ) : error ? (
            <ErrorText error={error} />
          ) : data.users.length === 0 ? (
            <p className="text-sm text-zinc-500">No team members to show yet.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {data.users.map((u) => (
                <li key={u.userId}>
                  <UserCard user={u} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </PageIsland>
  );
}

function UserCard({ user }: { user: TeamOverviewUserDTO }) {
  const max = Math.max(1, ...user.openByProject.map((p) => p.openTasks));
  return (
    <section className="card p-4" aria-label={`${user.displayName} workload`}>
      <h2 className="truncate font-medium text-zinc-100">{user.displayName}</h2>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Stat label="Open" value={user.openTasks} />
        <Stat label="Done" value={user.doneTasks} />
        <Stat label="Overdue" value={user.overdueTasks} warn={user.overdueTasks > 0} />
      </dl>
      <h3 className="mt-4 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Open tasks by project</h3>
      {user.openByProject.length === 0 ? (
        <p className="mt-1 text-xs text-zinc-500">No open tasks.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {user.openByProject.map((p) => (
            <li key={p.projectId} className="text-xs">
              <div className="flex items-baseline justify-between gap-2 text-zinc-300">
                <span className="min-w-0 truncate">{p.projectName}</span>
                <span className="shrink-0 tabular-nums text-zinc-400">
                  {p.openTasks} open {p.openTasks === 1 ? "task" : "tasks"}
                </span>
              </div>
              <div
                className="mt-0.5 h-2 overflow-hidden rounded-sm bg-zinc-800"
                role="img"
                aria-label={`${p.projectName}: ${p.openTasks} open ${p.openTasks === 1 ? "task" : "tasks"}`}
              >
                <div className="h-full rounded-sm" style={{ width: `${(p.openTasks / max) * 100}%`, backgroundColor: projectColor(p) }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="rounded-md bg-zinc-900 px-2 py-1.5">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className={`text-lg font-semibold tabular-nums ${warn ? "text-rose-400" : "text-zinc-100"}`}>{value}</dd>
    </div>
  );
}
