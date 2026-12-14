import { DASHBOARD_SCOPES, type DashboardDTO, type DashboardScope } from "@powerscape/shared";
import { Ban, Bell, ListTodo, RefreshCw, TriangleAlert, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRef, useState, type KeyboardEvent } from "react";
import { barSpring, crossFade, instant, pageIn, pageOut } from "../../lib/animations";
import { greeting, longDate, readDashboardScope, writeDashboardScope } from "../../lib/dashboard";
import { useMe } from "../../queries/useAuth";
import { useDashboard } from "../../queries/useDashboard";
import { useHasNoWorkspace } from "../../queries/useWorkspaces";
import { PageIsland } from "../shared/PageIsland";
import { ErrorText, PILL_GROUP, PILL_ITEM } from "../shared/ui";
import { NoWorkspaceState } from "../workspaces/NoWorkspaceState";
import { NeedsYou } from "./NeedsYou";
import { PortfolioHealth, TeamLoad, Upcoming } from "./SidePanels";
import { WhatMoved } from "./WhatMoved";

/** Home at /dashboard: what needs the viewer, how the projects are doing and what changed lately. */
export function DashboardPage() {
  if (useHasNoWorkspace()) return <NoWorkspaceState page="home dashboard" />;
  return <Dashboard />;
}

const SCOPE_LABEL: Record<DashboardScope, string> = { mine: "Mine", workspace: "Workspace" };
const SCOPE_HINT: Record<DashboardScope, string> = {
  mine: "Your own tasks and the projects you work on",
  workspace: "Everyone's work in this workspace",
};

function Dashboard() {
  const me = useMe();
  const [scope, setScope] = useState<DashboardScope>(() => readDashboardScope(me.id));
  const choose = (next: DashboardScope) => {
    setScope(next);
    writeDashboardScope(me.id, next);
  };
  const { data, isPending, isFetching, error, refetch } = useDashboard(scope);
  const reduced = useReducedMotion() ?? false;
  return (
    <PageIsland>
      {/* The header band stays at the top while the page scrolls under it. */}
      <div
        data-dashboard-header
        className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-t-xl border-b border-zinc-800 bg-zinc-950 px-6 py-3"
      >
        <h1 className="text-lg font-semibold text-zinc-100">Home</h1>
        <div className="flex shrink-0 items-center gap-2">
          <ScopeToggle scope={scope} onChange={choose} />
          <div className={`inline-flex ${PILL_GROUP}`}>
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              aria-label="Refresh"
              title="Refresh"
              className={`${PILL_ITEM} text-zinc-400 hover:text-zinc-100 disabled:opacity-60`}
            >
              <RefreshCw size={13} aria-hidden className={isFetching ? "motion-safe:animate-spin" : undefined} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
      </div>
      <div className="@container mx-auto max-w-6xl p-6" aria-live="polite" aria-busy={isFetching}>
        {isPending ? (
          <DashboardSkeleton />
        ) : !data ? (
          <ErrorText error={error} />
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={data.scope}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0, transition: crossFade } : { opacity: 0, y: -6, transition: pageOut }}
              transition={reduced ? crossFade : pageIn}
            >
              <DashboardBody data={data} name={me.displayName} />
            </motion.div>
          </AnimatePresence>
        )}
      </div>
    </PageIsland>
  );
}

/** Mine / Workspace as a segmented radiogroup, its highlight sliding between the two. */
function ScopeToggle({ scope, onChange }: { scope: DashboardScope; onChange: (scope: DashboardScope) => void }) {
  const reduced = useReducedMotion() ?? false;
  const refs = useRef(new Map<DashboardScope, HTMLButtonElement>());
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const i = DASHBOARD_SCOPES.indexOf(scope);
    const next = DASHBOARD_SCOPES[(i + step + DASHBOARD_SCOPES.length) % DASHBOARD_SCOPES.length]!;
    onChange(next);
    refs.current.get(next)?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Show" onKeyDown={onKeyDown} className={`inline-flex ${PILL_GROUP}`}>
      {DASHBOARD_SCOPES.map((s) => {
        const on = s === scope;
        return (
          <button
            key={s}
            ref={(el) => {
              if (el) refs.current.set(s, el);
              else refs.current.delete(s);
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            title={SCOPE_HINT[s]}
            onClick={() => onChange(s)}
            className={`${PILL_ITEM} relative ${on ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-200"}`}
          >
            {on && (
              <motion.span
                layoutId="dashboard-scope-pill"
                aria-hidden
                className="absolute inset-0 rounded-full bg-zinc-800"
                transition={reduced ? instant : barSpring}
              />
            )}
            <span className="relative">{SCOPE_LABEL[s]}</span>
          </button>
        );
      })}
    </div>
  );
}

function DashboardBody({ data, name }: { data: DashboardDTO; name: string }) {
  const { tiles } = data;
  const mine = data.scope === "mine";
  return (
    <>
      <p className="mb-4 text-sm text-zinc-400">
        <span className="text-zinc-200">
          {greeting(data.now)}, <span className="wrap-anywhere">{name}</span>.
        </span>{" "}
        It's {longDate(data.now)}.
      </p>
      <ul aria-label="Summary" className="mb-6 grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2 @min-[860px]:grid-cols-4">
        <Tile
          icon={ListTodo}
          label={mine ? "My open tasks" : "Open tasks"}
          value={tiles.openTasks}
          detail={`${tiles.overdueTasks} overdue · ${tiles.dueTodayTasks} today`}
          warn={tiles.overdueTasks > 0}
        />
        <Tile
          icon={TriangleAlert}
          label="Phases at risk"
          value={tiles.behindPhases + tiles.overduePhases}
          detail={`${tiles.behindPhases} behind · ${tiles.overduePhases} overdue`}
          warn={tiles.overduePhases > 0}
        />
        <Tile
          icon={Ban}
          label="Blocked"
          value={tiles.blockedOnTask + tiles.blockedOnPhase}
          detail={`${tiles.blockedOnTask} on tasks · ${tiles.blockedOnPhase} on phases`}
        />
        <Tile
          icon={Bell}
          label="Unread"
          value={tiles.unread}
          detail={`${tiles.unreadMentions} ${tiles.unreadMentions === 1 ? "mention" : "mentions"}`}
        />
      </ul>
      <div className="grid grid-cols-1 gap-4 @min-[860px]:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="min-w-0 space-y-4">
          <NeedsYou key={data.scope} tasks={data.needsYou} total={data.needsYouTotal} scope={data.scope} />
          <WhatMoved moved={data.moved} />
        </div>
        <div className="min-w-0 space-y-4" data-dashboard-side>
          <PortfolioHealth projects={data.projects} />
          <Upcoming upcoming={data.upcoming} />
          {data.teamLoad && <TeamLoad teamLoad={data.teamLoad} />}
        </div>
      </div>
    </>
  );
}

/** One summary figure. Display only: no existing view lists exactly what it counts. */
function Tile({ icon: Icon, label, value, detail, warn }: { icon: LucideIcon; label: string; value: number; detail: string; warn?: boolean }) {
  return (
    <li data-dashboard-tile className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3">
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-500">
        <Icon size={13} aria-hidden className="shrink-0" />
        <span className="truncate" title={label}>
          {label}
        </span>
      </span>
      <span className={`mt-1 block text-2xl font-semibold tabular-nums ${warn ? "text-rose-300" : "text-zinc-100"}`}>{value}</span>
      <span className="block truncate text-xs text-zinc-500" title={detail}>
        {detail}
      </span>
    </li>
  );
}

/** Grey blocks in the dashboard's shape while it loads. */
function DashboardSkeleton() {
  const block = "rounded-xl bg-zinc-900 motion-safe:animate-pulse";
  return (
    <div data-dashboard-skeleton aria-label="Loading Home" role="status">
      <div className={`mb-4 h-4 w-64 max-w-full ${block}`} />
      <div className="mb-6 grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2 @min-[860px]:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`h-[86px] ${block}`} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 @min-[860px]:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="space-y-4">
          <div className={`h-72 ${block}`} />
          <div className={`h-40 ${block}`} />
        </div>
        <div className="space-y-4">
          <div className={`h-56 ${block}`} />
          <div className={`h-40 ${block}`} />
        </div>
      </div>
    </div>
  );
}
