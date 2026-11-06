# Powerscape

Project plan and decisions: `docs/PROJECT_PLAN.md`.

## Rules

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
