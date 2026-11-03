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
