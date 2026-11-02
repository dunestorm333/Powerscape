# Powerscape

Project plan and decisions: `docs/PROJECT_PLAN.md`.

## Rules

- **Every action in a task's context menu must also be available in the task's focus view.** The
  focus view of a task is its task sheet (`TaskSheet.tsx`), the panel that opens from the card's
  title or its "Open…" entry. The context menu is the "..." menu on a task card (`TaskRow.tsx`).
  When you add, rename or remove an action in one, make the same change in the other in the same
  change, and note new actions in the plan. Actions that only make sense on the card (such as
  "Open…" itself) are the only exceptions.
