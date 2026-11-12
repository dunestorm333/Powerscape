import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { SearchScope } from "@powerscape/shared";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Search, X } from "lucide-react";
import {
  defaultScopeFor,
  flattenGroups,
  groupResults,
  isChipGroup,
  isEditableTarget,
  isSearchAllShortcut,
  isSearchShortcut,
  lastChip,
  limitToScope,
  moveIndex,
  scopeChips,
  scopeForShortcut,
  SEARCH_CHIP_KINDS,
  SEARCH_SCOPES,
  targetFor,
  toggleChip,
  type SearchChip,
  type SearchChipKind,
  type SearchItem,
} from "../../lib/search";
import { useSearch } from "../../queries/useSearch";
import { useUiStore } from "../../stores/uiStore";

/** Chip-row labels, per filter kind. */
const CHIP_LABEL: Record<SearchChipKind, string> = {
  members: "Tasks owned by",
  tags: "Tagged",
  projects: "In projects",
  phases: "In phases",
};

/**
 * The header search box; it expands into a results panel beneath it (combobox + listbox). Its
 * filters (members, tags, projects and phases picked as chips) narrow only these results — they
 * never change what a view shows — and clear when the panel closes.
 */
export function SearchHud() {
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;
  const reduce = useReducedMotion();
  const navigate = useNavigate();
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // A search starts in the current view when opened with Ctrl+F, on All when opened with "/"; the
  // crumbs or Alt+0-3 change it for this search.
  const [scope, setScope] = useState<SearchScope>(() => defaultScopeFor(pathname));

  // The active filters: any of each kind, combined across kinds; removed one chip at a time.
  const [chips, setChips] = useState<SearchChip[]>([]);
  const narrowed = useMemo(() => scopeChips(chips, scope), [chips, scope]);
  const { data, isFetching, error, pending } = useSearch(input, scope, chips);
  const hasQuery = input.trim().length > 0;
  // What counts: chips alone list the matching tasks in scope (the box can stay empty), a query or
  // prefix lists what it finds, and nothing applied shows nothing.
  const engaged = hasQuery || narrowed.length > 0;
  const expanded = open && engaged;
  const groups = useMemo(() => groupResults(engaged && data ? limitToScope(data, scope) : undefined), [data, engaged, scope]);
  const flat = useMemo(() => flattenGroups(groups), [groups]);
  // The page only frosts over when the search reaches beyond the view it is opened from; searching
  // within the current view leaves it crisp, and switching scope fades the frost in or out.
  const frosted = open && scope !== defaultScopeFor(pathname);

  function show() {
    if (!open) setScope(defaultScopeFor(pathname));
    setOpen(true);
  }
  /** Leaving the panel drops the filters: a search starts fresh every time it is opened. */
  function close() {
    setOpen(false);
    setChips([]);
  }
  const busy = pending || isFetching;

  useEffect(() => setActive(-1), [flat, scope]);

  // Ctrl+F focuses the search box from anywhere, starting in the current view's scope; "/" starts
  // it on All instead. Neither fires while typing in a field, where the usual cut and typing a
  // slash keep their meaning.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e) && !isSearchAllShortcut(e)) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      // onFocus's show() resets the scope to the current view; override it for "/" afterwards.
      inputRef.current?.focus();
      inputRef.current?.select();
      if (isSearchAllShortcut(e)) setScope("all");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(`${uid}-opt-${flat[active]?.key}`)?.scrollIntoView({ block: "nearest" });
  }, [active, flat, uid]);

  /** Toggle a member, tag, project or phase as a filter of these results; the panel stays open. */
  function addChip(item: SearchItem) {
    if (!isChipGroup(item.group)) return;
    const kind = item.group;
    setChips((cs) => toggleChip(cs, { kind, id: item.id, label: item.label, color: item.color }));
    // Empty the box after a pick, prefix included: the next filter starts by typing its own.
    setInput("");
    inputRef.current?.focus();
  }

  function choose(item: SearchItem) {
    const t = targetFor(item);
    if (t.to === "chip") {
      addChip(item);
      return;
    }
    close();
    setInput("");
    inputRef.current?.blur();
    if (t.to === "/projects/$projectId" && t.phaseId !== undefined) setPhaseToFocus(t.phaseId);
    if (t.to === "/board" || t.to === "/backlog") void navigate({ to: t.to, search: t.search ?? {} });
    else void navigate({ to: t.to, params: t.params });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const jump = scopeForShortcut(e.nativeEvent);
    if (jump) {
      e.preventDefault();
      setScope(jump);
      setOpen(true);
    } else if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey && expanded && flat[active] && flat[active]!.group !== "tasks") {
      // Tab filters by the highlighted member, tag, project or phase instead of leaving the box.
      e.preventDefault();
      addChip(flat[active]!);
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        close();
      }
    } else if (e.key === "`" && !e.ctrlKey && !e.altKey && !e.metaKey && open) {
      // Backtick undoes the filter applied last — mid-typing too, which is what sets it apart
      // from Backspace. With nothing to undo it stays an ordinary character.
      const last = lastChip(chips, scope);
      if (last) {
        e.preventDefault();
        setChips((cs) => toggleChip(cs, last));
      }
    } else if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.metaKey && input === "") {
      // With an empty box Backspace undoes the last filter as well.
      const last = lastChip(chips, scope);
      if (last) {
        e.preventDefault();
        setChips((cs) => toggleChip(cs, last));
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show();
      setActive((a) => moveIndex(a, e.key === "ArrowDown" ? 1 : -1, flat.length));
    } else if (e.key === "Enter" && expanded && flat[active]) {
      e.preventDefault();
      choose(flat[active]!);
    }
  }

  let offset = 0;
  return (
    <>
      {/* While the search box is focused (`open`) on a scope other than the current view's, everything below the header frosts over. The scrim
          is portalled to the body so its z-index is read against the header's (z-40) rather than
          inside it — a child of the header would paint over the header's own background. It stays
          mounted and fades via .search-scrim's transition (AnimatePresence can't render a
          createPortal child), matching the timing of the results panel below. */}
      {createPortal(<div aria-hidden className={`search-scrim ${frosted ? "" : "search-scrim-closed"}`} />, document.body)}
      <div ref={rootRef} className="relative w-full max-w-md">
        <div className="relative">
          <Search size={15} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-400" />
          <input
            ref={inputRef}
            data-search-input
            type="text"
            role="combobox"
            aria-label="Search tasks, tags, projects and phases"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={expanded && flat[active] ? `${uid}-opt-${flat[active]!.key}` : undefined}
            autoComplete="off"
            placeholder="Search tasks, tags, projects, phases"
            title="Ctrl+F to search this view, / to search All. Alt+0-3 to change where. Tab adds the highlighted member, tag, project or phase as a filter, ` takes the last one off. Start with @ for members, & for tags, % for projects, ! for tasks"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              show();
            }}
            onFocus={show}
            onKeyDown={onKeyDown}
            className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1.5 pr-3 pl-8 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <AnimatePresence>
          {open && (
            <motion.div
              initial={reduce ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: reduce ? 0 : 0.12 }}
              className="search-panel absolute top-full right-0 z-30 w-[max(100%,28rem)] max-w-[calc(100vw-2rem)] mt-1 max-h-96 overflow-y-auto p-1"
            >
              <nav aria-label="Search scope (Alt+0 to 3 to change)" className="flex items-center gap-0.5 border-b border-zinc-800 px-2 py-1.5 text-xs whitespace-nowrap text-zinc-400">
                <span className="mr-1">Search in</span>
                {SEARCH_SCOPES.map((s, i) => (
                  <span key={s.scope} className="flex items-center gap-0.5">
                    {i > 0 && <span aria-hidden>/</span>}
                    <button
                      type="button"
                      aria-current={scope === s.scope ? "true" : undefined}
                      title={`Alt+${s.key}`}
                      onClick={() => {
                        setScope(s.scope);
                        inputRef.current?.focus();
                      }}
                      className={`rounded px-1.5 py-0.5 font-medium ${scope === s.scope ? "bg-zinc-800 text-zinc-50" : "text-zinc-300 underline-offset-2 hover:underline"}`}
                    >
                      {s.label}
                      <kbd aria-hidden className="ml-1 text-[10px] font-normal text-zinc-400">{s.key}</kbd>
                    </button>
                  </span>
                ))}
              </nav>
              {narrowed.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-800 px-2 py-1.5 text-xs text-zinc-400">
                  {SEARCH_CHIP_KINDS.map((kind) => {
                    const ofKind = narrowed.filter((c) => c.kind === kind);
                    if (ofKind.length === 0) return null;
                    return (
                      <span key={kind} className="flex flex-wrap items-center gap-1">
                        <span>{CHIP_LABEL[kind]}</span>
                        {ofKind.map((c) => (
                          <button
                            key={`${c.kind}-${c.id}`}
                            type="button"
                            onClick={() => setChips((cs) => toggleChip(cs, c))}
                            aria-label={`Remove ${c.label} from the filter`}
                            className="flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-100 hover:bg-zinc-700"
                          >
                            {c.color && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />}
                            {c.label} <X size={11} aria-hidden />
                          </button>
                        ))}
                      </span>
                    );
                  })}
                </div>
              )}
              {expanded && (
                <>
              <div role="status" className="sr-only">
                {busy ? "Searching" : error ? "Search failed" : `${flat.length} results`}
              </div>
              <ul id={listId} role="listbox" aria-label="Search results">
                {groups.map((g) => {
                  const start = offset;
                  offset += g.items.length;
                  return (
                    <li key={g.key} role="presentation">
                      <div role="presentation" className="px-2 pt-2 pb-1 text-xs font-semibold tracking-wide text-zinc-400 uppercase">
                        {g.label}
                      </div>
                      <ul role="group" aria-label={g.label}>
                        {g.items.map((item, i) => {
                          const idx = start + i;
                          return (
                            <li
                              key={item.key}
                              id={`${uid}-opt-${item.key}`}
                              role="option"
                              aria-selected={idx === active}
                              onPointerMove={() => idx !== active && setActive(idx)}
                              onClick={() => choose(item)}
                              className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm ${idx === active ? "bg-zinc-700 text-zinc-50" : "text-zinc-200"}`}
                            >
                              {item.color && <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />}
                              <span className="min-w-0 flex-1 truncate">{item.label}</span>
                              {item.detail && <span className="max-w-[45%] shrink-0 truncate text-xs text-zinc-400">{item.detail}</span>}
                              {item.group !== "tasks" && (
                                <span aria-hidden className={`shrink-0 text-[10px] ${idx === active ? "text-zinc-300" : "text-zinc-500"}`}>
                                  {chips.some((c) => c.kind === item.group && c.id === item.id) ? "filtered" : "Tab"}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
              {flat.length === 0 && (
                <p className="px-2 py-3 text-sm text-zinc-400">
                  {error ? "Search failed. Try again." : busy ? "Searching..." : "No results."}
                </p>
              )}
                </>
              )}
              <p className={`sticky bottom-0 mt-1 bg-zinc-900 px-2 pt-1.5 pb-1 text-[11px] text-zinc-400 ${expanded ? "border-t border-zinc-800" : ""}`}>
                <span className="block">
                  <span className="font-medium text-zinc-500">Filters:</span> <kbd>@</kbd> members · <kbd>&amp;</kbd> tags · <kbd>%</kbd> projects · <kbd>!</kbd> tasks
                </span>
                <span className="mt-1 block border-t border-zinc-800 pt-1">
                  <span className="font-medium text-zinc-500">Actions:</span> <kbd>Tab</kbd> add filter · <kbd>Enter</kbd> open · <kbd>`</kbd> undo filter
                </span>
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
