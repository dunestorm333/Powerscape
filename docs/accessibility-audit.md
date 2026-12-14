# Accessibility audit (0.14.5.0)

What was checked, what was fixed, and what is still open. The automated part runs on every test
run: `npx vitest run --root frontend src/a11y`.

## How it was checked

- **axe-core 4.14** (dev dependency of the frontend) in jsdom component tests, WCAG 2.0/2.1/2.2
  A and AA rules. Helper: `frontend/src/a11y/axe.ts`; fixtures: `frontend/src/a11y/fixtures.tsx`
  (representative projects, phases, tasks with tags, owners, sub-tasks, archive and team data; the
  API is the real `endpoints` object with every call spied).
- **Keyboard**: tests drive the dialogs and popovers with keys (arrows, Enter, Escape, Tab) and
  check where focus lands; a scan of every `onClick` on a non-interactive element (div, li, span,
  svg) for a role, tab stop or keyboard route; a scan of every `outline-none` for a replacement
  focus style.
- **Drag and drop**: each thing that can be dragged was traced to a keyboard route.

Colour contrast is **not** checked by axe here: jsdom has no layout or computed colours (see
"Still open").

## Coverage

Pages the `g` chord reaches (`frontend/src/a11y/pages.a11y.test.tsx`):

| Chord | Page | Also covered |
| --- | --- | --- |
| g d | Home (experimental features on) | |
| g r | Roadmap | a project open in its focus panel (the roadmap's modal) |
| g p | Personal Board | the new-task form |
| g t | Team Board | |
| g l | Backlog | the new-task form |
| g m | Team | |
| g a | Archived | |
| g s | Settings | the Global, Workspace and Tags tabs |

Dialogs and popovers (`frontend/src/a11y/dialogs.a11y.test.tsx`, `search.a11y.test.tsx`):
the task sheet; its Tags picker (with tags, with none, and while naming a new one); its Owner and
Phase fields; a task card's "…" menu (portalled); a confirmation dialog; the Schedule dialog; the
new-project dialog; Move to roadmap; Delegate; the shortcuts help; the notifications panel; the
titlebar search and its results.

## Fixed

1. **Modals gave focus back to the page body on close.** Radix returns focus only to a
   `Dialog.Trigger`, and every modal in the app is opened by a plain button, so after Escape,
   Cancel or a confirm, keyboard users started again from the top of the page. `Modal` now
   remembers what had focus when it opened and returns focus there (a dialog's own `returnFocus`
   still wins). One fix in `components/shared/ui.tsx` covers every `Modal`/`ConfirmDialog`.
2. **Tags picker: a keyboard user could leave it open behind them.** Tabbing out of the list kept
   it open (only a click outside closed it). It now closes when focus moves elsewhere.
3. **Tags picker, empty state.** "No tags yet" was a plain list item inside the listbox
   (axe: `aria-required-children`, `listitem`). The listbox is now only rendered when it has
   options; the message is a paragraph, and the box reports `aria-expanded="false"` and no
   `aria-controls` while there is nothing to list. The picker's button now has `aria-controls`
   pointing at the pop-up while it is open.
4. **Task sheet, "Waiting on" search.** Its box had `aria-controls` pointing at a results list that
   isn't in the page until something matches (axe: `aria-valid-attr-value`). It is now set only
   while the list is shown.
5. **Task dock "Move to" group** (every board page). The group's name came from `aria-label` on
   a plain `span`, which ARIA doesn't allow (axe: `aria-prohibited-attr`), so screen readers could
   drop it. The name is now visually hidden text inside the labelling span.
6. **Roadmap bars had no visible focus.** The bars are focusable and move with the arrow keys,
   but the SVG group suppressed the outline and drew nothing instead. A focused bar now shows an
   indigo ring just outside it (only on keyboard focus).

## Drag and drop: keyboard routes

| Drag | Keyboard route | Checked by |
| --- | --- | --- |
| Tag chip onto a task | Task sheet > Tags: Add/Edit button, arrows + Enter to toggle, type to create, each chip's "Remove tag" button | test |
| Member chip onto a task | Task sheet > Owner (a labelled select); card menu > Delegate… | test |
| Priority chip onto a task | Task sheet priority picker | existing tests |
| Task card to another phase | Card menu > "To <phase>"; task sheet > Phase select | test |
| Task card up or down | Card menu > Move up / Move down (sub-tasks too) | test |
| Task card onto the dock (Backlog, My board, Unscheduled, Roadmap, Archive, Delegate) | Card menu > Move to backlog… / my board… / Unscheduled / roadmap…, Archive task, Delegate… | test (menu items) |
| Task onto another task (nest) | Card menu > Make sub-task of… / Move to another task… | code review |
| Blocker handle onto a task | Task sheet > Waiting on: search and pick | code review |
| Project tag / member chip onto a roadmap bar | Project panel: tag picker and Members card (labelled selects) | code review |
| Roadmap bar (reschedule) | Focus the bar, arrow keys | existing tests |
| Phase column reorder | Phase menu > move back / forward | code review |
| Task sheet / label column resize | Focus the handle, arrow keys | existing tests |

## Keyboard and focus, otherwise

- Every `onClick` on a non-interactive element has a keyboard route: backdrops (close on Escape),
  options in comboboxes (driven from their input), a card's description (the title button opens
  the same sheet), the blocker drag handle (see above).
- Every `outline-none` has a replacement focus style (menu items and list rows highlight; inputs
  change border), except the roadmap bars, fixed above. Everything else uses the global
  `:focus-visible` outline in `index.css`.
- Escape closes the task sheet, menus, the Tags picker, search, the notifications panel and every
  modal, and returns focus to the opener (checked by tests).
- Menus focus their first item, move with arrows/Home/End and close on Tab.

## Still open

- **Colour contrast (dark theme), needs a real browser to confirm per element.** Computed from the
  tokens: `zinc-500` text, used widely for secondary text and hints, is 3.7:1 on `zinc-900` and
  3.1:1 on `zinc-800` (AA needs 4.5:1 for normal text); `zinc-600` text is 2.3:1. `zinc-400` and
  lighter pass (5.8:1 and up). Light theme `zinc-500` on white is 4.8:1 (passes). Raising the
  token would change the look of every page, so it was left for a design decision. Tiny text
  (the dock's 8px MOVE label, 10–11px hints) makes this worse.
- **Real browser checks jsdom can't do**: contrast over project colours (bars, card headers tinted
  with the project colour), focus-ring visibility on coloured surfaces, zoom to 200% and reflow at
  320px, screen reader announcements (live regions for toasts and the go-mode hint), and reduced
  motion.
- **Radix modal focus guards**: axe reports Radix's focus guards and the aria-hidden page behind a
  modal as focusable-inside-aria-hidden. They can't take focus while the modal is open, so the
  suite ignores just those nodes for that one rule (`axe.ts`).
- **The Tags picker's button** says `aria-haspopup="listbox"` while its pop-up also holds the
  search box and colour swatches; `"dialog"` would describe it better. Left as is: screen readers
  announce both as a pop-up.
- The header filter bar (filter chips row) was not changed here, as it is being reworked; its chips
  are buttons and its drags have the routes above.
