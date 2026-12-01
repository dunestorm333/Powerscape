import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { SearchScope } from "@powerscape/shared";
import { AnimatePresence, animate, motion, useReducedMotion } from "motion/react";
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
  priorityChip,
  setCompletion,
  takeCompletionKey,
  takePriorityKey,
  targetFor,
  taskIdQueryOf,
  toggleChip,
  type SearchChip,
  type SearchChipKind,
  type SearchItem,
} from "../../lib/search";
import { crossFade, instant, pageIn } from "../../lib/animations";
import { useNarrowTitlebar } from "../../lib/responsive";
import { ANCHORED_OPEN_WIDTH, centredSearchBox, measureHeader } from "../../lib/searchPlacement";
import { useSearch } from "../../queries/useSearch";
import { useOpenInWorkspace } from "../../hooks/useWorkspaceNavigation";
import { useUiStore } from "../../stores/uiStore";

/** Chip-row labels, per filter kind. */
const CHIP_LABEL: Record<SearchChipKind, string> = {
  completion: "Only",
  priority: "Priority",
  members: "Tasks owned by",
  tags: "Tagged",
  projects: "In projects",
  phases: "In phases",
};

/**
 * The header search box; it expands into a results panel beneath it (combobox + listbox). Its
 * filters (members, tags, projects and phases picked as chips, and Open or Complete typed as "," or
 * "." at the start) narrow only these results — they never change what a view shows — and clear
 * when the panel closes.
 *
 * Focused, the full box slides to the header's centre and widens when the header has room for it
 * clear of the breadcrumb and the controls beside it; otherwise it widens in place. It slides
 * back on close.
 *
 * On a window too narrow for it beside the breadcrumb the box folds into a magnifier
 * button. The button or a search hotkey unfolds it over the titlebar with focus in it; Escape, or
 * a click outside while the box is empty, folds it again, so a query in progress keeps it open.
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
  const openIn = useOpenInWorkspace();
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // A search starts in the current view when opened with Ctrl+F, on All when opened with "/"; the
  // crumbs or Ctrl+0-4 change it for this search.
  const [scope, setScope] = useState<SearchScope>(() => defaultScopeFor(pathname));
  const narrow = useNarrowTitlebar();
  // Whether the narrow titlebar's box is unfolded; it starts folded whenever the width crosses.
  const [revealed, setRevealed] = useState(false);
  useEffect(() => setRevealed(false), [narrow]);
  const folded = narrow && !revealed;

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

  // Focused with room for it, the full box moves to the header's centre and grows: `x` is its
  // offset from where it sits anchored at the right of its slot. Null keeps it anchored there.
  const [centred, setCentred] = useState<{ x: number; width: number } | null>(null);
  function place() {
    const root = rootRef.current;
    const slot = root?.parentElement;
    const m = root && !narrow ? measureHeader(root) : null;
    const box = m && centredSearchBox(m.header, m.leftLimit, m.rightLimit);
    if (!box || !slot) {
      setCentred(null);
      return;
    }
    // Anchored, the box's right edge is the slot's (it overflows its small slot leftwards).
    const anchoredLeft = slot.getBoundingClientRect().right - box.width;
    setCentred({ x: Math.round(box.left - anchoredLeft), width: box.width });
  }

  function show() {
    if (!open) {
      setScope(defaultScopeFor(pathname));
      place();
    }
    setOpen(true);
  }
  /**
   * Leaving the panel drops the filters: a search starts fresh every time it is opened. On a narrow
   * titlebar an empty box folds back into its icon; one holding a query stays open.
   */
  function close() {
    setOpen(false);
    setCentred(null);
    setChips([]);
    // Deferred like Escape's fold below, so the event that closed it finishes with the box in place.
    if (!inputRef.current?.value.trim()) setTimeout(() => setRevealed(false));
  }
  /** Unfolds the narrow titlebar's box (a no-op when it isn't folded) so the input can take focus. */
  function unfold() {
    flushSync(() => setRevealed(true));
  }
  const busy = pending || isFetching;

  // The header's room changes with the window: re-place an open box as it resizes.
  const placeNow = useRef(place);
  placeNow.current = place;
  useEffect(() => {
    if (!open) return;
    const onResize = () => placeNow.current();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, narrow]);

  // Where the full box is: closed in its slot, open there, or open in the centre.
  const placement = narrow ? "narrow" : centred ? "centred" : open ? "open" : "closed";
  // Reduced motion snaps the box between places, so it cross-fades instead of travelling.
  const placed = useRef(placement);
  useEffect(() => {
    if (placed.current === placement) return;
    const was = placed.current;
    placed.current = placement;
    if (reduce && rootRef.current && was !== "narrow" && placement !== "narrow") {
      void animate(rootRef.current, { opacity: [0, 1] }, crossFade);
    }
  }, [placement, reduce]);

  // A "#<id>" match is highlighted at once, so Enter opens it; otherwise nothing is until the arrows move.
  useEffect(() => setActive(flat[0]?.idMatch ? 0 : -1), [flat, scope]);

  // Ctrl+F focuses the search box from anywhere, starting in the current view's scope; "/" starts
  // it on All instead. Neither fires while typing in a field, where the usual cut and typing a
  // slash keep their meaning.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e) && !isSearchAllShortcut(e)) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      unfold();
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
    jumpTo.current = null;
    close();
    setInput("");
    inputRef.current?.blur();
    if (t.to === "/projects/$projectId" && t.phaseId !== undefined) setPhaseToFocus(t.phaseId);
    const go = () => {
      if (t.to === "/board" || t.to === "/backlog" || t.to === "/unscheduled") void navigate({ to: t.to, search: t.search ?? {} });
      else void navigate({ to: t.to, params: t.params });
    };
    // A task found by id may be in another workspace: switch to it first.
    if (item.idMatch) openIn(item.workspaceId, go);
    else go();
  }

  // Enter on "#<id>" before its results have arrived waits for them, then opens the task if found.
  const jumpTo = useRef<number | null>(null);
  useEffect(() => {
    if (jumpTo.current === null || pending || isFetching) return;
    const first = flat[0];
    if (first?.idMatch && first.id === jumpTo.current) choose(first);
    else jumpTo.current = null;
  });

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
      if (narrow) {
        // Escape always folds the narrow titlebar's box, query or not; the query is kept for next time.
        // Folded after this key event has finished: the project focus view checks for its Esc on the
        // document, after this handler, and must still find focus in the box (data-esc-local) — an
        // input removed at once would leave focus on the body and the view would close.
        e.preventDefault();
        setTimeout(() => setRevealed(false));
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
    } else if (e.key === "Enter" && expanded && taskIdQueryOf(input) !== null && !(flat[active]?.idMatch && flat[active]!.id === taskIdQueryOf(input))) {
      // "#<id>" whose results are still on their way: open the task once they arrive.
      e.preventDefault();
      jumpTo.current = taskIdQueryOf(input);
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
      {/* The narrow titlebar's magnifier. It stays mounted (hidden) while the box is unfolded: removed
          in its own click, it would leave the click on a detached node, which the project focus view's
          outside-click check can't place in the titlebar, and the view would close. */}
      {narrow && (
        <button
          type="button"
          data-search-toggle={folded ? "" : undefined}
          aria-label="Search"
          title="Search (Ctrl+F for this view, / for All)"
          hidden={!folded}
          onClick={() => {
            unfold();
            inputRef.current?.focus();
          }}
          className={`size-8 place-items-center rounded-md border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 ${folded ? "grid" : "hidden"}`}
        >
          <Search size={15} aria-hidden />
        </button>
      )}
      {!folded && (
        <motion.div
          // Remounted across the breakpoint, so the full box's width and offset never carry over.
          key={narrow ? "narrow" : "full"}
          ref={rootRef}
          // Esc closes (or folds) the search only, never the project focus view behind it.
          data-esc-local
          data-search-unfolded={narrow ? "" : undefined}
          data-search-open={open ? "" : undefined}
          data-search-centred={centred ? "" : undefined}
          // Open, the box grows leftwards out of its small slot, or moves to the header's centre and
          // grows wider still; the slot keeps its size, so nothing else in the header moves.
          className={narrow ? "absolute inset-x-4 top-1/2 z-50 -translate-y-1/2" : "relative z-50 shrink-0"}
          initial={false}
          animate={
            narrow
              ? undefined
              : { width: centred ? centred.width : open ? ANCHORED_OPEN_WIDTH : "100%", x: centred ? centred.x : 0 }
          }
          transition={reduce ? instant : pageIn}
        >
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
              placeholder="Search"
              title="Ctrl+F to search this view, / to search All. Ctrl+0-4 to change where. Tab adds the highlighted member, tag, project or phase as a filter, ` takes the last one off. Start with @ for members, & for tags, % for projects, ! for tasks; , for open only, . for complete only; $h, $m or $l for High, Medium or Low priority"
              value={input}
              onChange={(e) => {
                // A leading "," or "." (or one right after a kind prefix) becomes the Open or Complete chip,
                // and "$h", "$m" or "$l" a priority chip.
                const typed = takeCompletionKey(e.target.value);
                if (typed) setChips((cs) => setCompletion(cs, typed.completion));
                const level = takePriorityKey(typed ? typed.rest : e.target.value);
                if (level) setChips((cs) => toggleChip(cs, priorityChip(level.priority)));
                setInput(level ? level.rest : typed ? typed.rest : e.target.value);
                show();
              }}
              onFocus={show}
              onKeyDown={onKeyDown}
              className="w-full text-ellipsis rounded-md border border-zinc-700 bg-zinc-900 py-1.5 pr-3 pl-8 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <AnimatePresence>
            {open && (
              <motion.div
                initial={reduce ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: reduce ? 0 : 0.12 }}
                // Centred, the panel matches the box; anchored right it may be wider, growing leftwards.
                className={`search-panel absolute top-full right-0 z-30 w-full ${centred ? "" : "min-w-[min(34rem,calc(100vw-2rem))]"} max-w-[calc(100vw-2rem)] mt-1 max-h-96 overflow-y-auto p-1`}
              >
                <nav aria-label="Search scope (Ctrl+0 to 4 to change)" className="flex flex-wrap items-center gap-x-0.5 gap-y-1 border-b border-zinc-800 px-2 py-1.5 text-xs text-zinc-400">
                  <span className="mr-1">Search in</span>
                  {SEARCH_SCOPES.map((s, i) => (
                    <span key={s.scope} className="flex items-center gap-0.5 whitespace-nowrap">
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
                            <motion.button
                              key={`${c.kind}-${c.id}`}
                              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                              animate={{ opacity: 1, scale: 1 }}
                              transition={reduce ? crossFade : pageIn}
                              type="button"
                              onClick={() => setChips((cs) => toggleChip(cs, c))}
                              aria-label={`Remove ${c.label} from the filter`}
                              className="flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-zinc-100 hover:bg-zinc-700"
                            >
                              {c.color && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />}
                              {c.label} <X size={11} aria-hidden />
                            </motion.button>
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
                    <span className="font-medium text-zinc-500">Filters:</span> <kbd>@</kbd> members · <kbd>&amp;</kbd> tags · <kbd>%</kbd> projects · <kbd>!</kbd> tasks · <kbd>,</kbd> open · <kbd>.</kbd> complete · <kbd>$h</kbd>/<kbd>$m</kbd>/<kbd>$l</kbd> priority
                  </span>
                  <span className="mt-1 block border-t border-zinc-800 pt-1">
                    <span className="font-medium text-zinc-500">Actions:</span> <kbd>Tab</kbd> add filter · <kbd>Enter</kbd> open · <kbd>`</kbd> undo filter
                  </span>
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </>
  );
}
