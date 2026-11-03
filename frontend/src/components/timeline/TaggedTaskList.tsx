import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { endpoints } from "../../api/endpoints";
import { ErrorText } from "../shared/ui";
import { TASK_STATUS_LABEL } from "../projects/TaskForm";

/** The roadmap tasks carrying a tag, grouped by project; each opens in its project's focus view. */
export function TaggedTaskList({ tagId }: { tagId: number }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["tag-tasks", tagId],
    queryFn: () => endpoints.tagTasks(tagId),
  });
  if (isLoading) return <div className="p-8 text-zinc-400">Loading tasks…</div>;
  if (error) return <div className="p-8"><ErrorText error={error} /></div>;
  if (!data || data.length === 0) {
    return <p className="p-8 text-zinc-400">No roadmap tasks have this tag.</p>;
  }
  const groups = new Map<number, { name: string; tasks: typeof data }>();
  for (const t of data) {
    const g = groups.get(t.projectId) ?? { name: t.projectName, tasks: [] };
    g.tasks.push(t);
    groups.set(t.projectId, g);
  }
  return (
    <div className="flex-1 overflow-auto px-6 py-4">
      {[...groups.entries()].map(([projectId, g]) => (
        <section key={projectId} className="mb-5">
          <h2 className="mb-1 text-sm font-semibold text-zinc-200">{g.name}</h2>
          <ul className="divide-y divide-zinc-800 rounded-md border border-zinc-800">
            {g.tasks.map((t) => (
              <li key={t.id}>
                <Link
                  to={t.isBacklog ? "/backlog" : "/projects/$projectId/tasks/$taskId"}
                  params={t.isBacklog ? undefined : { projectId: String(t.projectId), taskId: String(t.id) }}
                  search={t.isBacklog ? { task: t.id } : undefined}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-zinc-900"
                >
                  <span className="truncate">{t.title}</span>
                  <span className="shrink-0 text-xs text-zinc-400">
                    {t.phaseName} · {TASK_STATUS_LABEL[t.status as keyof typeof TASK_STATUS_LABEL] ?? t.status}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
