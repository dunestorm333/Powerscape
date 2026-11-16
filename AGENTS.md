# Powerscape

Project plan and decisions: `docs/PROJECT_PLAN.md` (the spec in §2 to §8, and the phases still to
build in §9). It is long, so read the section you need (`grep -n "^##" docs/PROJECT_PLAN.md`)
rather than the whole file. Finished phases are in `docs/PROJECT_PLAN_ARCHIVE.md`: open one phase
there only when you need how a built feature was specified, and never read that file in full.

## Rules

- **Never mention phases or plan sections in source code.** Comments, test names, section
  dividers and config comments must not say which phase or part of the plan a feature was built
  for (no "Phase 6.17", "§2.4", "PROJECT_PLAN.md", "spec §…", or links to plan files). That history
  belongs in the plan and git. Keep comments short and say what the code does and why. "Phase"
  as a domain term (a project's phases) is fine.

- **Every action in a task's context menu must also be available in the task's focus view.** The
  focus view of a task is its task sheet (`TaskSheet.tsx`), the panel that opens from the card's
  title or its "Open…" entry. The context menu is the "..." menu on a task card (`TaskRow.tsx`).
  When you add, rename or remove an action in one, make the same change in the other in the same
  change, and note new actions in the plan. Actions that only make sense on the card (such as
  "Open…" itself) are the only exceptions.

- **Every page in the sidebar must be reachable from the go-to shortcuts.** The sidebar's pages
  are the links in `Sidebar` (`AppShell.tsx`); go-to is the `g` chord: the `ShortcutAction` type
  and `CHORD` map in `frontend/src/lib/shortcuts.ts`, the actions handled in
  `KeyboardShortcuts.tsx`, and the shortcut list and go-mode hint it renders. When you add a page
  to the sidebar, give it a key in `CHORD` in the same change, and update the navigate case, the
  help dialog, the go-mode hint (including its `aria-label`) and any tests or docs that list the
  keys.

- **Every Kanban view shows the same filter bar, and any tag or member chip can be dragged onto a
  task in all of them.** The Kanban views are a project's focus view opened from the roadmap, the
  backlog and My board: `PhaseCanvas.tsx` (My board renders it with `personal`),
  `BacklogPage.tsx` and `PersonalBoardPage.tsx`. Each shows the filters from `KanbanFilters.tsx`:
  the Completion toggle plus the Tags and Members sections. Visibility never depends on the view,
  so a filter added to one is added to all three and My board keeps its Members section. Where the
  user can edit, every tag and member chip is draggable and every task card section and sub-task
  row accepts the drop (a tag is added to the task, a member becomes its owner); the task sheet's
  Tags picker and Owner field stay the keyboard-accessible fallback.

- **Every view's header controls share one pill style, stay anchored to the top of the view, and
  a header change in one view is made in the others.** The header toolbars are the roadmap's
  `TimelineControls` (`TimelineView.tsx`) and the canvas actions pill (`PhaseCanvas.tsx`, which
  also serves My board; `LayoutToggle.tsx` is its segmented control). They are built from the
  shared `PILL_GROUP` and `PILL_ITEM` classes in `components/shared/ui.tsx`: controls sit in dark
  bordered pill groups (`rounded-2xl border-zinc-700 bg-zinc-950/60 p-1`) whose items are quiet
  rounded `h-[22px] px-2.5 text-xs` buttons separated by `h-4 w-px` dividers, with a view's primary
  CTA as the group's filled `bg-indigo-500` item. A toolbar always sits in a band whose bottom edge
  carries the same grey outline as the view's title band (`border-b border-zinc-800`), so the
  controls read as part of the view's header. A toolbar must always be visible while its view
  scrolls: it sits outside the scrolling content, or is `sticky top-0` inside it with an opaque
  background, so it stays anchored to the top of the view. When you add, remove, move or restyle a
  header control in one view, make the same change in the others in the same change, using those
  shared classes rather than restyling by hand.
