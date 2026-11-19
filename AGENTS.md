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
  user can edit, every tag and member chip is draggable and every task card section accepts the
  drop (a tag is added to the task, a member becomes its owner); a sub-task row accepts member
  chips only, since tags belong to top-level tasks. The task sheet's Tags picker and Owner field
  stay the keyboard-accessible fallback.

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

- **Never edit a migration that has shipped; change the schema with a new migration.** Migrations
  are the numbered `NNN_name.sql` files in `backend/src/db/migrations/`. The runner records each
  file's name in `schema_migrations` and skips it from then on, so an edit to a file that a
  deployed database has already run never reaches that database, and the code then queries a
  column or table it doesn't have. Any migration in a commit on `main` or in a released version
  counts as shipped. To change the schema, add the next numbered file that takes an existing
  database from the old shape to the new one, and make it safe on a fresh install too
  (`IF NOT EXISTS`, `IF EXISTS`). Add the file to the expected list in
  `backend/tests/postgres.test.ts`, and when a change moves or renames a column or table, add a
  test there that rebuilds the previous schema, runs `migrate` and checks the app still loads.
  The only exception is a deliberate squash of all migrations into a new baseline, which the user
  must ask for.

- **Never leave UI cut off.** No text, chip, badge, button or popover may be clipped by its
  container or the viewport, at any width or with long names or many items. Where content may not
  fit, handle it deliberately: wrap it, truncate it with an ellipsis (and a `title` or tooltip
  with the full text), or move the rest behind an overflow control such as a "+n" button that
  opens a list (see the filter bars in `KanbanFilters.tsx` and the roadmap label's chips). A
  control that must stay visible, such as an overflow button or a remove button, sits outside the
  part that shrinks or clips. A popover inside a container that clips (`overflow-hidden`) is
  rendered in a portal and positioned from its trigger. Check a change with many items, long
  names and a narrow window before calling it done.

- **Animate every change of context and every control's activation.** Switching what a view
  shows (a page, a tab, a workspace, a panel or view mode) or activating a control (a toggle,
  segmented control, menu, popover or dialog) always has some motion: a slide, fade or scale of
  the content, a highlight that slides between options (`layoutId`), or a short state transition.
  Nothing swaps instantly. Use `motion/react` with the shared transitions in
  `frontend/src/lib/animations.ts` (`pageIn`, `pageOut`, `crossFade`, `barSpring`) rather than new
  timings, and honour reduced motion (`useReducedMotion`): drop the travel and keep a short
  cross-fade. Content that is leaving keeps showing its own data until it is gone, so it never
  flickers to empty or new content mid-transition.
