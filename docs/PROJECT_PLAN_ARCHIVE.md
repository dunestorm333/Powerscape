# Powerscape — Completed Development Phases

> The finished phases of [PROJECT_PLAN.md](PROJECT_PLAN.md) §9, moved here in full so the live plan
> stays short. Every item is ticked. This file is a record: read the one phase you need
> (`grep -n "^### Phase" docs/PROJECT_PLAN_ARCHIVE.md`), and plan new work in the live plan.
> Section references (§2, §5.5 and so on) point at the live plan.

---

### Phase 2: Timeline & Dependencies

- [x] Working calendar (`packages/shared/calendar.ts`)
- [x] Auto-shift engine (topological, §6.2) with the full unit-test list
- [x] Custom SVG TimelineView with draggable project bars and live preview
- [x] Dependency links (add/edit/remove, lag/lead), visual arrows
- [x] Cycle and self-dependency detection
- [x] Pinned projects + conflict reporting; move preview/confirm dialog
- [x] Transactional move endpoint + audit batches + undo

**Deliverable**: Drag a project, see dependents shift (correctly for multi-predecessor graphs), confirm, and undo.

### Phase 3: Tasks, Project Phases & Subscribers

- [x] Task CRUD within phases, owner selection
- [x] Project phases as checklists: create/rename/reorder/delete, progress bar
      (done ÷ total), project roll-up, drag tasks within and between phases
- [x] Phase overdue notification: when a phase's end date passes with tasks still open, the project
      owner (project manager) gets one in-app bell notification (`phase_overdue`), once per overdue
      episode, from the reminder job, following the owner's overdue switch (§2.4)
- [x] Phase escalation levels: On track / Behind / Overdue, shown as a badge on the phase header
      and the roadmap phase row (§2.4)
- [x] Tests: a phase is notified once on the day after its end date passes with open tasks; empty,
      all-done, archived, completed-project and personal-board phases are skipped;
      rescheduling the end re-arms the notice; the overdue switch off suppresses it; the
      notification reaches only the project owner; blocked phases are included; the badge and the
      notice agree (`backend/tests/phaseOverdue.test.ts`, `packages/shared/src/phases.test.ts`)
- [x] Project focus view (§5.5): overlay route over the roadmap, phase
      canvas with tasks grouped by phase, inspector, project-colour theming, task detail sheet;
      basic open/close transition (refined in Phase 6)
- [x] Phase dependencies: finish → start, cycle check, blocked state, To-do gate,
      phase date moves and shifting via the shared scheduler with confirm/undo, unblock notifications
- [x] Timeline: expandable projects with phase sub-bars filled to progress; project bars filled to
      overall progress
- [x] Project subscribers + task-level overrides (add / exclude)
- [x] In-app notifications for subscriber milestone events
- [x] Tests: progress maths (incl. empty phases and roll-up), phase completion and blocking,
      multi-predecessor phases, cycle rejection, phase date shifting and project extension;
      subscriber resolution; notifications; task/phase APIs

**Deliverable**: Tasks organised into dependent phases (checklists), with notifications and subscribers.

### Phase 3.5: Project moves, move lock and roadmap phase blocks (short, between Phases 3 and 4)

This phase makes moving a project bar carry its phases with it, adds a lock to prevent accidental
moves, and makes an expanded project bar a taller block that contains its phases.

- [x] Project moves carry phases: moving a project (drag, or a dependency-driven auto-shift) shifts
      its phases' dates and their tasks' reminders by the same number of working days. The move
      preview and confirm dialog mention the phase shifts, and the whole move is one audit batch
      that a single undo reverses.
- [x] Move lock: a toggle in the roadmap header bar (next to the zoom control) that locks the project
      bars so they can't be moved, to prevent accidental drags. While locked, dragging and the
      arrow-key move do nothing, bars show a default cursor, and the header and bar labels say the
      roadmap is locked; opening a project, expanding phases and zooming still work. The toggle is
      a button with `aria-pressed`, off by default, and remembered per user in this browser (like
      the expanded rows). It only guards moves made on the roadmap, not edits made in a project's
      focus view.
- [x] Phases inside the project block: expanding a project on the roadmap makes its bar a taller
      block that extends down over the project's phase rows, with each phase drawn inside it as a
      bar on the
      same line as its label in the left column, which keeps its phase rows as today. The block
      keeps the project's colour and progress fill, and the title strip stays at the top.
      Collapsing animates the block back
      to its original single-row height and hides the phases. Dragging the block, the move lock
      and dependency arrows keep working in both states, with arrows still attaching to the
      project's own row, and the expanded state is remembered as today.
- [x] Tests: a project move shifts phase dates across weekends, applies to dependents of an
      auto-shift, and undoes in one step; the lock blocks drag and keyboard
      moves, still allows opening a project, and is remembered (and survives unavailable storage); an
      expanded project renders its phases inside a taller block and collapsing restores the
      original height; dragging and the lock work in both states

**Deliverable**: Moving a project moves its phases with it, project moves can be locked, and
expanded roadmap projects show their phases inside a taller block.

### Phase 3.6: Draggable phase dependency chains (short, between Phases 3 and 4)

Phase dependencies are set today only through the "Depends on…" picker, and the canvas never
draws the connections. This phase lets an editor drag a chain from one phase to another in the
project focus view to link them. Once connected, the chain collapses to a very small link that
shows the dependency while keeping the canvas compact.

- [x] Chain handle: each phase column header in the focus view's phase canvas has a small
      chain-link handle on its right edge, shown to editors only (viewers see the links but no
      handles). The handle has a tooltip ("Drag to a phase that waits on this one") and a
      grab cursor
- [x] Dragging the chain: pressing on the handle and dragging draws a chain of small links from
      the handle to the pointer. The chain sags and sways slightly as it follows the pointer
      (spring animation) and lengthens or shortens with the distance. It works with mouse, touch
      and pen (pointer events), and the canvas scrolls horizontally when the pointer nears its
      edge. The phase the chain starts from becomes the **predecessor**: dropping on phase B
      makes B depend on the starting phase (finish → start, §2.4)
- [x] Drop targets: while dragging, phases that can be linked highlight as the chain nears them,
      and the chain end snaps to the hovered column's header. Phases that can't be linked (the
      phase itself, an existing link, or a link that would create a cycle) are dimmed and show
      the reason, using the same rules and wording as the picker. Dropping on an invalid phase
      or on empty canvas, or pressing Esc, retracts the chain back into its handle and changes
      nothing
- [x] Connecting: dropping on a valid phase opens the existing "Make B depend on A?" confirmation
      with its shift preview (dependent phases that would move, project extension), so the
      result and undo match the picker exactly. On confirm the chain pulls tight and shrinks into
      the compact link; on cancel it retracts
- [x] Compact link: a connected dependency is drawn as a fine chain (the roadmap's chain style at
      about three quarters of its size, in the amber and indigo colours of the focus view) from the predecessor
      column's right edge to the dependent column's left edge, with a single small chain-link
      glyph (about 12 px) at its midpoint, so it takes no extra space between columns. Links to
      phases in other lanes route around columns rather than across task cards. Waiting and
      unblocked links differ by icon as well as colour (a lock on the glyph while the dependent
      phase is waiting), never colour alone. When a predecessor completes, its outgoing links play
      the existing brief unlock highlight
- [x] Link actions: hovering or focusing a compact link enlarges it slightly and shows "B waits on
      A". Clicking it (or Enter when focused) opens a small menu with **Remove link**, which uses
      the existing removal and undo. Links are keyboard-focusable in canvas order
- [x] Unchanged: the "Depends on…" picker, "Waiting on" chips and their remove buttons stay as the
      keyboard and screen-reader way to add and remove dependencies, and nothing here changes
      the API, the data model or the scheduler. The roadmap doesn't draw phase dependency links
- [x] Breaking a link: removing a dependency (link menu, chip, or undoing a new link) breaks
      its connector into chain links that snap apart and fly off, fading; reduced motion just
      removes it
- [x] Roadmap chains: project dependency arrows on the roadmap are drawn as small taut chains
      along the same curves, with a ring on each bar they attach to, following the bars' spring
- [x] Chaining projects: each roadmap bar an editor can change has a chain handle on its right
      edge. Dragging it onto another bar links them (finish → start) the same way as phases:
      targets highlight or dim with the reason, the chain snaps and pulls tight, and an Undo toast
      follows. Hovering a chain shows a glyph whose menu has **Remove link**, and the chain breaks
      apart. Linking needs edit rights on both projects; the move lock doesn't apply. Pinned
      projects are never chainable: their handle is hidden, dropping on one dims it with "Cannot
      chain pinned Projects", the Dependencies card says to unpin it, and the server refuses the
      link at either end
- [x] One chain per project: a project leads on to at most one project and waits on at most one,
      so linked projects form single lines. Once chained onward its handle is in use until the link
      is removed. The server enforces this, and the Dependencies card follows it. Phases still allow
      several links
- [x] Spacing: phase columns sit 36 px apart so a short length of chain shows between neighbours,
      and a link that skips columns routes over their tops with the same 12 px clearance from
      the columns on every side
- [x] Reduced motion: with `prefers-reduced-motion`, the chain is drawn as a straight line with no
      sag, sway, tightening or retract animation, and connecting replaces it with the compact link
      straight away
- [x] Tests: drag-and-drop from a handle onto a phase opens the confirmation with the right
      predecessor and dependent and adds the dependency on confirm; cancel, Esc and drops on
      empty canvas or invalid phases leave dependencies unchanged; self, duplicate and cyclic
      targets are refused with the picker's reasons; viewers get no handles; compact links render
      for every dependency, show the waiting lock, and remove via their menu with undo; links are
      reachable by keyboard; reduced motion skips the animations *(component tests in
      `frontend/src/components/projects/chain/PhaseChains.test.tsx` on the real `PhaseCanvas` with
      spied endpoints, plus two-phase-loop and undo cases in `backend/tests/phaseDependencies.test.ts`.
      jsdom can't turn Enter into a click, so the keyboard case checks a focusable native button;
      reduced motion is set through Motion's cached flag, which a Motion upgrade could break)*

**Deliverable**: In the project focus view, editors link phases by dragging an animated chain
from one phase to another, and every phase dependency shows on the canvas as a small link that
can be removed in place.

### Phase 3.7: Due status, pinned tasks and the floating dock (short, between Phases 3 and 4)

Tasks get a simple due status, a way to pin them for their owner, and a dock of task actions
that floats at the bottom of the focus view, where it reads as a drop target.

- [x] Due status: a task shows **Due today** and **Overdue**, in the workspace's time zone, until
      it is done (from its reminder, Phase 4.5). The status sits on task cards and in task detail,
      with Overdue in red and Due today in amber, each with an icon and text, never colour alone.
      Done tasks show no status
- [x] Pinned tasks: pinned tasks appear in a **Pinned** list in the sidebar, across all
      projects, each showing its title, project, and due status, and opening the task in its
      project's focus view when clicked. A task leaves the list when it is done, unpinned,
      deleted, or reassigned
- [x] Delegate reassigns: **Delegate** (dock or menu) always opens the reassignment dialog. It
      lists the project's members other than the current owner, and nothing changes until a new
      owner is chosen; cancelling leaves the owner unchanged. The change is one undo step and
      the new owner is notified
- [x] Floating task dock: the dock floats at the bottom centre of the project focus view, as a
      raised bar with a shadow that stays put while the canvas scrolls, so it is clearly where
      tasks can be dropped. While a task is dragged it lifts and grows slightly, each target
      shows as a larger drop target with its action, and the one under the pointer highlights. It
      sits above the canvas but below the task sheet, menus and dialogs, leaves room so the last
      task in each column can still be scrolled into view, and fits a narrow window by shortening
      to icons
- [x] Tests: Due today and Overdue across the date boundary and in the workspace time zone, none
      for done tasks; the Pinned list updates on done, delete and reassignment; Delegate
      requires a different member, cancel changes nothing, and undo restores the owner; the dock
      floats at the bottom centre while the canvas scrolls and enlarges while a task is dragged

**Deliverable**: Tasks show a simple Due today or Overdue status, can be pinned in their owner's
sidebar, and are delegated to another member, from a dock floating at the bottom of the focus
view.

### Phase 3.8: Sub-tasks, single owner and task card refinements (short, between Phases 3 and 4)

Tasks can have sub-tasks, one level deep, to break a task into steps without giving each its own
schedule. Alongside it: a project has exactly one owner, task status becomes a stepped slider on
a clearer card, roadmap blocks get borders, and a seed script builds a sample database.

- [x] Sub-tasks: a task can have sub-tasks (`parent_id`); a sub-task can't have its own, and
      always stays in its parent's phase and project. Moving the parent to another phase moves its
      sub-tasks; deleting it deletes them, as one undo step
- [x] No reminder of their own: a sub-task has no reminder, so it shows no due status and never
      triggers a notification. It does count toward the phase's progress
- [x] Simple status: a sub-task is only To do or Done, not the four-step status of a task
- [x] Promote a sub-task: a sub-task can be moved out of its parent to become a top-level task, from
      its actions menu ("Make this a task") and from its sheet. It stays in the same phase and is
      placed directly after its former parent. It keeps its title, description, owner
      and To do / Done status, and from then on has the full four-step status and can have a
      reminder. It is one undo step, which returns it under its parent
      *(implemented in `POST /api/tasks/:id/promote`. A sub-task shared with a linked task can't
      be promoted until the tasks are unlinked, and the action is hidden there)*
- [x] Single owner: a project has exactly one owner, `projects.owner_id`. Members
      are added with a role only; the owner can't be demoted below admin. Ownership changes
      through the project's Owner field or a crown button on a member, and the previous owner
      stays on as an admin
- [x] Status stepper: a task's status is a stepped slider of four icon steps (To do, In progress,
      Review, Done) with a sliding thumb, used on the task card (directly under the title) and,
      large, in the task sheet's footer beside Save. A sub-task uses the same widget with only To
      do and Done, small on its row and large in its sheet. Steps after To do are disabled while the
      phase is blocked; the arrow keys move between steps
- [x] Task card: the title, description (clamped to three lines) and status form a tinted header
      under a hard border and above a divider, followed by the badges, owner and reminder. Sub-tasks
      are listed below with a square elbow arrow and an inline "Add sub-task" (title only). The task
      sheet says "Part of ..." for a sub-task and hides its phase
- [x] Roadmap: every project block has a border in its colour (pinned stay dashed, conflicts
      red), and an expanded row shows up to six member avatars before the "+n" overflow, with
      names only for one or two members
- [x] Seed script: `npm run seed` builds a realistic sample workspace (users, projects across
      every status, phases and dependencies, tasks and sub-tasks, linked tasks, tags,
      personal boards, the shared backlog, subscribers, invitations, sessions and notifications)
      with the password `Password123`; it refuses to replace an existing database unless forced
      (`-- --force` or `SEED_FORCE=1`). See the README for connection-string examples.
- [x] Tests: one level deep, same phase and project, moves and deletes with the parent (undo
      restores all), only To do or Done, no due status or overdue notification,
      progress counts them; one owner, ownership transfer
- [x] Tests for promoting: the sub-task becomes top-level in the same phase right after its former
      parent, keeps its fields, can then have a reminder and sub-tasks of its own, and one undo
      puts it back under its parent
      *(in `backend/tests/promoteTask.test.ts`; undo and redo are covered, as are the refusals
      for top-level and mirrored sub-tasks)*

**Deliverable**: Tasks can be broken into one level of sub-tasks (and a sub-task promoted
back to a task), projects have a single owner, status is a stepped slider on a clearer card, and a
sample database is one command away.

### Phase 4: Personal Board, Tags & Search

- [x] Personal (Per-User) Kanban Board — A new section on the left hand side-bar which re-uses the
      existing code on the Roadmap view. The board looks and works like the roadmap detail (phase
      lanes, task rows, status slider, dock, sub-tasks, tags), minus phase links and
      the project inspector. Each user has a hidden personal project that never appears on the
      roadmap, in the team overview or in anyone else's search, and that even admins can't open.
      Tasks added here are separate from the Roadmap. It supports moving tasks to and from the main
      Roadmap, and both moves are one undoable step. Any task you can edit can be moved to your
      board, whoever owns it: a confirmation says it leaves the roadmap and is reassigned to you,
      and its sub-tasks go with it. It is offered in the task sheet, in the card's menu ("Move to
      my board…") and as a target, My board, in the floating dock. On the board, "Move to
      roadmap…" in the card menu or task sheet picks a project and phase. Delegate has no one to
      hand a task to there.
- [x] Team Overview — per-user workload (open tasks, tasks per project)
- [x] Tagging support - ability to tag individual tasks with coloured tags.
- [x] Filters support in the roadmap detail and the personal board, in a bar at the top by:
      - Members
      - Tags
      - Completion status
- [x] Settings — account, team management, invitations
- [x] Search HUD - Search for tasks, tags, projects and phases. It lives in the header as a
      search box and expands out into a results panel beneath it, like VS Code's search bar:
      results are grouped by type (tasks, tags, projects, phases) and update as you type, the
      arrow keys move through them, Enter opens the highlighted one and Esc closes the panel.
      Opening a result goes to it: a task or phase opens in its project's focus view, a project
      opens its focus view. The panel only shows what the user
      can access
- [x] Duplicate task - copy a task with all its sub-tasks from the card's menu or the task
      sheet, on the roadmap detail and the personal board. The copy is placed right after the
      original, keeps its owner and tags, and starts again at To do; it is one
      undoable step
- [x] Tests: personal tasks stay off the Roadmap, moving a task to and from the board (and its
      undo), tags create/assign/remove, each Kanban filter alone and combined, Team Overview
      counts (open tasks, tasks per project), search across tasks, tags, projects and phases,
      duplicating a task with its sub-tasks (and its undo)

**Deliverable**: A richer user experience for filtering individual tasks and Personal Kanban
support.

### Phase 4.5: Task reminders and dated phases (short, between Phases 4 and 5)

Tasks have no dates of their own and get an optional reminder, so dates belong to phases, which
are set directly.

- [x] Phase dates: a phase has its own start and end date. Defaults: a new project
      has no phases (they are added manually); a first phase starts on the project's start, and a
      later phase starts and ends on the working day after the previous phase ends. A phase must
      sit within its project's dates (with the offer to extend the project), and moving its end
      shifts dependent phases with the "this will move N phases" confirmation and undo. Empty
      phases keep their dates
- [x] No task dates: tasks have no start or due date anywhere (card, sheet, forms, API, data
      model), and nothing about a task moves a phase's dates. Sub-tasks have no dates either
- [x] Reminder: every top-level task can have a reminder, a date and time in the workspace's time
      zone, set in the task sheet and shown on the card. It is optional; a task without one
      never notifies. When it is reached, the task's owner gets one in-app notification
      (`task_reminder`) linking to the task. It isn't sent for done or unowned tasks, and changing
      the reminder after it fired arms it again. Sub-tasks have no reminder
- [x] Due status from the reminder: a task shows **Due today** on its reminder's day and
      **Overdue** once the reminder time has passed until it is done. The
      Pinned list orders by reminder (none last)
- [x] Moves and shifts: when a phase moves (a project move, a dependency shift or a schedule
      change), its tasks' reminders move with it by the same number of working days, keeping
      their time. Moving a task to another phase, to the board or to the roadmap keeps its
      reminder; "Move to roadmap…" picks only a project and phase
- [x] Personal board: board phases have no dates at all (no date fields, no escalation,
      no shifting), while board tasks have reminders, due status and notifications exactly as on
      the roadmap
- [x] Tests: phase dates set directly, defaults for new phases, project bounds and
      dependency shifting from a phase's own end, empty phases keeping their dates; tasks
      rejected with dates; reminder sent once at its time to the owner, skipped for done and
      unowned tasks, re-armed when changed; Due today and Overdue from the reminder across the
      time-zone boundary; reminders moving with a shifted phase; board phases without dates and
      board reminders

**Deliverable**: Phases carry the dates and tasks carry an optional reminder that notifies their
owner, on the roadmap and the personal board alike.

### Phase 4.6: Unified schedule calendar (short, between Phases 4.5 and 5)

Phase dates are set in one place per project: a single Schedule calendar shows every phase of
the project and lets you pin each one's start and end on it.

- [x] Schedule calendar: a "Schedule" button in the project focus view (and "Schedule…" in a phase's
      menu, or a click on its dates, which open on that phase) opens one dialog with a single scrolling calendar of whole
      months from the project's start to its end (wider if a phase already lies outside).
      Every phase is drawn on it as a coloured band (up to three stacked on a day, the selected
      phase thicker), with the selected phase's start and end days marked S and E. Weekends are
      shaded and days outside the project can't be pinned. Only editors see it, and not on the
      personal board, whose phases have no dates
- [x] Pinning: a list of the phases sits beside the calendar, each showing its dates and length in
      working days. Pick a phase, then click a day to pin its start and the next click pins its
      end (a Start/End toggle switches between them). Pinning a start after the end moves the end to
      the same day, and an end before the start moves the start back, so a range never inverts.
      Arrow keys move between days. All pins are held in the dialog and saved together with Save
      dates, as one undoable step; Cancel discards them
- [x] Compact: a "Compact phases" button lays the phases out back-to-back in their order: the
      first keeps its start and each next one starts the working day after the previous one ends,
      keeping its length in working days. It also pulls overlapping phases apart and doesn't
      touch phase dependencies. It fills the calendar for review (it can run past the project's
      end, which is flagged and blocks Save) and nothing is saved until Save dates
- [x] Expand: an "Expand phases" button next to Compact stretches the phases across the project
      in their order: it splits the project's span, from its start to its end, into consecutive
      blocks of equal calendar days (weekends counted), so the first phase starts when the project
      starts and the last ends when it ends. A span that doesn't divide evenly gives the spare day
      to the earlier phases; when there are more phases than days every phase still gets one day
      and the overflow past the project's end is flagged and blocks Save, as with Compact. It
      doesn't touch phase dependencies, and nothing is saved until Save dates
- [x] Project dates in the dialog: the list starts with the project's own dates. Selecting it and
      clicking days pins its start and end on the same calendar (marked PS and PE). Moving the
      start carries every phase with it by the same working days, keeping their spacing. Project
      dates and phase pins are saved together by Save dates as one undoable step: the project move
      previews and pushes dependent projects (listed in the confirmation), its own phases are taken
      as pinned rather than shifted again, and a phase ending after the pinned end extends the
      project in the same save. A project with no phases can still have its dates set
- [x] New phases: a new phase is created with the default dates (starting and ending the working
      day after the previous phase ends) and pinned on the calendar afterwards; the phase menu
      links to the Schedule calendar
- [x] Phases can't be moved from the roadmap: the phase sub-bars on the roadmap only open the
      project's focus view at that phase, with no dragging
- [x] Apply as entered: the dates pinned are applied as given. Phases that wait on a pinned phase
      are pushed later only where a dependency is violated, never earlier, and the "this will
      move N phases" confirmation lists them (with the phases the user pinned marked) before
      saving; if a push would pass the project's end it offers to extend the project, as
      elsewhere. A phase pinned in the same save is never pushed: pins that break a dependency
      among themselves are refused with the earliest start allowed
- [x] Reminders: a saved change of a phase's dates moves its tasks' reminders by the same number
      of working days as the phase's start moved, keeping their time, as for any phase move. A
      moved reminder never lands on a weekend: a Saturday goes to the Friday before and a Sunday to
      the Monday after (this applies to every reminder move: phase shifts and project moves).
      With working weekends (Phase 6.19) a weekend is a working day, so a reminder may land on one
- [x] Tests: the schedule endpoint applies several phases as one step (and its undo), dependents
      pushed with their reminders, pinned phases never pushed, refusal naming the earliest start,
      project end and start effects, no-op edits, body validation, other projects' phases,
      viewer and outsider access; the shared preview and schema; compacting (gaps, overlaps,
      weekends, lengths kept); expanding evenly (the spare day going early, a lone phase and none,
      more phases than days overflowing the project); setting the project's dates with the phases
      (phases carried with its start, reminders moved, dependent projects pushed, project-only
      dates, one undo); pinning a start or an end (dragging the other end along), the months the
      calendar spans, the phases covering a day, changed-pin detection, inline validation, and the
      schedule confirmation in the frontend helpers
- [x] Same calendar everywhere: the project's Schedule card opens this calendar (`ScheduleCalendar`)
      under its Dates field, with the phases drawn on it and Start/End pinning as in the dialog.
      Reschedule still previews and moves only the project's dates, so its phases stay put. The
      New project dialog shows it beside the form

**Deliverable**: A project's phase dates are pinned together on one Schedule calendar.

### Phase 4.7: Reopening a sub-task reopens its Done task (short, between Phases 4.6 and 5)

A task that was marked Done stays Done today when one of its sub-tasks is unticked again. This phase
makes the task fall back to Review so it can't sit complete with open work under it.

- [x] Auto-revert: when a task's status is Done and one of its sub-tasks is set back to To do (or a
      new open sub-task is added to it), the task's status changes to Review in the same step.
      A task that is not Done is left alone. The revert applies wherever the sub-task is
      toggled (task card, sub-task sheet, focus view)
- [x] Undo: the sub-task change and the task's revert are one undoable step, so undo restores both
      the sub-task and the Done status
- [x] Feedback: the status slider moves back to Review straight away, with no extra confirmation
- [x] Tests: unticking a sub-task of a Done task reverts it to Review; adding an open sub-task to a
      Done task does too; non-Done tasks keep their status; unticking on a task whose other
      sub-tasks are all Done still reverts; undo restores both; the status change is returned to the client

**Deliverable**: A task marked Done drops back to Review as soon as one of its sub-tasks is reopened.

### Phase 4.8: Whole-chain phase unlocking (short, between Phases 4.7 and 5)

A phase that is chained to others, directly or through a run of phases, stays locked until every
task in every phase before it in the chain is done, not only in the phase it directly follows.

- [x] Whole-chain blocking: a phase is blocked while any phase upstream of it is incomplete,
      following its dependencies all the way back (if phase 3 depends on 2 and 2 depends on 1,
      phase 3 waits on both 1 and 2; a phase with several predecessors waits on all of their
      chains)
- [x] Waiting on: the lock and the "Waiting on" chips list every incomplete upstream phase, the
      direct ones first and the indirect ones marked as such, so it is clear why a phase is
      locked. Dependency arrows and the stored links are unchanged (only direct links are drawn
      and edited)
- [x] Unlocking: a phase unlocks, with its brief highlight and the "you can start" notification
      to its tasks' owners, only when the last incomplete upstream phase completes. Re-blocking
      works the same way: reopening or adding a task in any upstream phase locks every downstream
      phase again, and tasks already past To do in them keep their status
- [x] Empty phases: a phase with no tasks counts as complete for the phases after it only once it
      is itself unblocked, so an empty middle phase can't be used to skip the chain
- [x] Tests: blocking through a chain of three or more phases, a phase with two chains converging,
      an empty middle phase, a diamond shape, listing direct and indirect "Waiting on" phases,
      unlocking and its notification only when the last upstream phase completes, re-blocking from
      a reopened task or sub-task upstream (including the Phase 4.7 revert of a Done task),
      guarded status changes (a task can't leave To do while blocked), and the personal board
      (no phase dependencies, so unaffected)

**Deliverable**: A chained phase unlocks only when all the phases before it in the chain are fully
done.

### Phase 4.9: Search bar improvements (short, between Phases 4.8 and 5)

The Search HUD (Phase 4) gets a visible scope, a member filter and a more readable results panel.

- [x] Scope breadcrumb: the search box and its results panel show a breadcrumb naming where the
      search runs (the scopes are listed below), and the results are limited to that scope.
      Clicking another crumb switches the scope for that search without leaving the current view.
      Default: the scope resets each time the box is opened
- [x] Readable panel: the results panel and search box are given a solid, near-opaque surface
      (less transparency or blur) so result text, group headings and the highlighted row stay
      legible over the roadmap or board behind them, in light and dark themes, meeting the
      same text contrast as the rest of the app
- [x] Member filter: on the Roadmap scope, search also finds members by name (a Members group in
      the results). Picking one doesn't navigate: it adds a removable chip in the panel and
      narrows the task results to tasks that member owns, so several members can be combined (any
      of them) and a query can be left empty to list their tasks. It is not offered on My board,
      which only holds your own tasks, so the chips are hidden and ignored there (and come back when
      the scope switches back)
- [x] Prefixes: a leading character limits the search to one kind of result: `@` members, `&`
      tags, `%` projects, `!` tasks. The rest of the text is the term, and a bare prefix lists that
      kind. Picking a member adds it as a filter chip; picking a task or project opens it as
      usual. Phases have no prefix and
      are only found without one. A hint line in the panel lists the prefixes. Default: only a
      prefix at the very start counts, so "plain @ann" is an ordinary search
- [x] Shortcut: Ctrl+F focuses the search box (selecting its text) from anywhere in the app and
      starts the search in the current view's scope; `/` also focuses it but starts the search on
      All. Neither does anything while typing in a text field, a text area or a dropdown, where
      cutting and typing keep their usual meaning, and neither needs another modifier (on macOS
      Ctrl+F is the Control key, not Command)
- [x] Search scopes: All, Roadmap, My board and Backlog. The Backlog
      is its own scope; All searches all three. Alt+0 (All), Alt+1 (Roadmap), Alt+2 (My
      board) and Alt+3 (Backlog) jump straight to one; the crumbs show the keys. A search opened with Ctrl+F starts in the
      current view (Roadmap, My board or Backlog on their pages and a project's; All on other
      pages), and one opened with `/` starts on All
- [x] Tests: results limited to the active scope for tasks, tags, projects and phases (and My
      board results never leaking into Roadmap scope or the reverse), the breadcrumb following
      the current view and switching scope, member
      results and the owner filter (one, several, an empty query, never on the board), each
      prefix limiting results to its kind (and a bare prefix listing it, a prefix mid-text being
      ordinary), the Ctrl+F and `/` shortcuts (alone, not in text fields, and their starting
      scopes), and the panel's text contrast in both themes

**Deliverable**: Search shows which scope it covers, can be narrowed to chosen members, and
stays readable over the page behind it.

### Phase 4.11: Roadmap phase rows (short, between Phases 4.9 and 5)

The phases drawn under an expanded project on the roadmap were thin lines with small text. They are
made much taller so the space in the project block is used more efficiently, and the roadmap
can collapse or expand every project at once.

- [x] Taller rows: each phase line under an expanded project is about 60% taller (48 px instead of
      30) with a phase bar of 34 px instead of 16, and the name and progress beside it are
      larger (13 px). The project's own bar, the label column and the dependency arrows keep
      lining up, since every position comes from the same row layout
- [x] Collapse all: a button in the roadmap's controls reads "Collapse all" while any project
      shows its phases, and closes every project's phases at once; when none is open it reads
      "Expand all" and opens them all. The choice is remembered per user in this browser, like
      a single project's toggle, and it covers every project on the roadmap
- [x] Tests: the row layout, label column and block height follow the phase row height (they are
      tested against it, not a fixed number), and expanding or collapsing every row at once and
      remembering it per user

**Deliverable**: Expanded projects on the roadmap show their phases as larger, easier to read bars,
and one button collapses or expands them all.

### Phase 4.12: A Roadmap target, the pinned group and the pin button (short, between Phases 4.11 and 5)

Pinning a task takes it over, the personal board's dock gets a Roadmap target that mirrors My
board, and the sidebar's pinned tasks get a more prominent home.

- [x] Pin takes the task over: dropping a task on the dock's **Pin** target, or choosing it from
      the menu, pins the task and reassigns its owner to the signed-in user in the same
      undoable step. A task that is already pinned but owned by someone else is still taken
      over. The former owner isn't notified, and the new owner (you) gets no notification
      for your own action
- [x] Roadmap target: on the personal board the dock has a **Roadmap** target, in the place
      of My board (which is only offered on the roadmap). Dropping a top-level task on it opens
      the same project-and-phase picker as "Move to roadmap…" in the card menu and task sheet,
      and the move is one undoable step. Sub-tasks can't be dropped on it. It is a drop target
      like My board, so the menu route stays the keyboard alternative
- [x] Pinned group: the sidebar's Pinned list moves to the bottom of the sidebar, just above the
      account row, and the whole group (heading and all pinned tasks) sits inside one red border
      that glows and pulses slowly (a 4 second cycle), not each task. With nothing pinned the
      group keeps a plain border and doesn't glow. With reduced motion the pulse stops and the
      glow stays steady. A long list scrolls inside the group, which takes at most 40% of the
      sidebar
- [x] Pin button: every top-level task on the roadmap and the personal board has a pin icon just
      left of its "..." menu, and the task sheet has the same pin beside its close button (for
      editors). One click pins: the task's owner becomes the signed-in user, in one undoable step
      with the usual toast, and it appears in the sidebar's Pinned group. A task that is already
      pinned for you shows a filled red pin, and clicking it unpins: the task keeps its owner.
      Sub-tasks have no pin
- [x] Task sheet has every card-menu action: besides Duplicate, Move to my board, the pin and the
      Phase field it already had, the sheet gets Move up, Move down (top-level tasks, among the
      cards shown in the phase) and the delete action, which asks to confirm and closes the sheet
      once deleted
- [x] Tests: pinning a task sets the pin and the owner in one patch and undo restores both

**Deliverable**: Dropping a task on Pin takes it over and pins it, the personal board's
dock moves a task to the roadmap through the project and phase picker, and the pinned tasks sit
in a glowing red group at the bottom of the sidebar, with a pin button on each task to put it there.

### Phase 4.13: Task panel, titlebar and pinning refinements (short, between Phases 4.12 and 5)

A round of interface changes on top of the earlier phases: the task panel sits beside the phase
canvas, and search lives in a full-width titlebar that stays usable above a project's focus view.

- [x] Pinned tasks carry no label: a pinned task shows no badge on the card or in the task
      sheet. The sidebar's empty Pinned message reads "Tasks you pin show up here."
- [x] Beside the canvas: opening a task puts the panel on the right of the phase canvas and the
      canvas narrows to the space left of it. The columns keep their size and scroll sideways
      within that space, the filter bar and ruler fit it, and the floating dock is centred in the
      free area so the panel never covers it. The panel doesn't dim or lock the canvas and
      has no click-away backdrop: the canvas stays usable beside it, clicking another task opens
      that task in the panel, and Esc or the close button closes it. On narrow screens (under
      640 px) it still covers the whole view. Its left corners are rounded
- [x] Switching tasks: picking another task while the panel is open keeps the panel in place at
      its width, so the canvas doesn't resize or jump; only the panel's content changes, sliding
      out to the left and the next task sliding in from the right (a quick fade with reduced
      motion)
- [x] Resizable: dragging the panel's left edge (or the arrow keys when it has focus) changes
      its width, from 384 px up to what leaves the canvas 320 px. The width starts at 576 px and
      is remembered in this browser
- [x] Titlebar: the header runs across the whole window, above the sidebar: the Powerscape logo
      and name on the left, the search box in the middle and the notification bell at the top
      right (its list opens right-aligned beneath it). The sidebar starts below it with the
      navigation
- [x] Search above the focus view: the header stays on top, undimmed and usable, while a project's
      focus view is open. The focus view starts below the header, and using the search box
      doesn't close it. For that the focus view isn't modal: it doesn't trap focus or lock
      the page behind it, and Esc closes it
- [x] Tests: the task panel's width limits and its remembering (including unavailable storage)
- [x] Drag a filter chip onto a task: the tag and member chips in the filter bar can be dragged
      onto any task card section or sub-task row (the target highlights). A tag is added to the
      task's tags; a member becomes its owner (an undoable save, with a toast). This is a shortcut
      for the task sheet's Tags picker and Owner field, which already offer both, so the sheet
      needs no new action

**Deliverable**: The task panel sits next to the phase canvas, which shifts left to make room, and
can be resized; search sits in a full-width titlebar that stays usable over a project's focus
view; pinned tasks carry no label.

### Phase 6: Polish & Animations

- [x] Motion.dev spring animations on timeline
- [x] Staggered dependent project shifts
- [x] Micro-interactions (hover, click, completion)
- [x] Focus transitions (§5.5): shared-element zoom from the bar, colour flood,
      staggered content, task-level zoom, reduced-motion and low-power fallbacks
- [x] Light, dark and device (follow OS) themes, saved per user (chosen in the Profile page's
      Appearance section)
- [x] Responsive layout: full editing on desktop and tablet; read-only timeline and task views on mobile
- [x] Keyboard shortcuts

**Deliverable**: A polished, delightful user experience.

*Notes on this phase.* The focus view's shared-element zoom, colour flood and
staggered content were already in place (the task-level "zoom" is the task panel's spring slide
beside the canvas, from Phase 4.13).
Phase 6 added: a low-power fallback that swaps the zoom for a short cross-fade when the user
prefers reduced motion, the OS asks to reduce transparency, or the first transition is measured to
drop frames (the flag is remembered for the session — `frontend/src/lib/lowPower.ts`); the roadmap
stops animating while a project is focused; micro-interactions (bar/card/column hover lifts and a
completion "pop" on the status stepper, plus a confetti burst from the top of the screen when the
edit that lands a phase's last open task completes it — `frontend/src/lib/confetti.ts`); a mobile
(< 640px) read-only mode for the timeline, board and task views; and global keyboard shortcuts
(`/` search, `n` new project, `?` help, `g` then `r`/`b`/`l`/`t`/`a`/`s` navigation; its hint sits
where the task dock does, in the dock's style, slides the dock off screen for the five seconds it
is up, then swaps back). See `frontend/src/lib/{responsive,shortcuts,microInteractions}.ts`.

### Phase 6.4: Shared backlog (between Phases 6 and 6.5)

The workspace gets a shared backlog: a sidebar section that holds unscheduled tasks for the whole
workspace, not inside any project phase, so it has no lanes or dates. Tasks reach it from the
roadmap or the board and lose their reminder. The floating dock's targets are Pin, Backlog,
Delegate, My board and Eliminate.

- [x] Dock: the floating dock at the bottom of the focus view and on the board has the
      targets Pin, Backlog, Delegate, My board and Eliminate (My board only on the roadmap).
      Dropping a task on Backlog moves it to the shared backlog; dropping on Pin, Delegate or
      Eliminate does the same as their menu entries
- [x] Pin is a flag: a task has a stored pinned flag. Pin sets the flag and
      assigns the task to the signed-in user. The owner's Pinned sidebar list shows their flagged
      tasks, ordered by reminder (none last). Unpin clears the flag and keeps the owner
- [x] Delegate reassigns: Delegate in the card menu and dock opens the owner picker to hand the task
      to someone else. It does the same as the task sheet's Owner field, as one undoable step
- [x] Eliminate deletes: Eliminate in the card menu and dock deletes the task after a confirmation
      that names it and its sub-tasks. It is undoable (default chosen here: an undo window, like
      the other undoable actions)
- [x] Backlog view: a new sidebar section, placed next to My board. It shows every backlog task in
      the workspace as a grid of cards that wraps across rows (horizontal) and down the page
      (vertical), with no phase lanes, no phase headers and no dates. Cards look like board task
      cards (title, owner, tags, sub-task progress, status). Cards can be dragged to reorder within
      the grid; the order is saved for the workspace, so everyone sees the same order
- [x] Backlog is global: there is one backlog for the workspace, not a personal one and not inside
      any personal project. Every signed-in user can see it and its tasks follow the normal access
      rules for tasks. Backlog tasks appear in search like roadmap tasks and in the team overview
      under their owners
- [x] Creating in the backlog: a "New task" action in the backlog view adds a task straight into
      it. Its owner is optional and defaults to none
- [x] Unowned tasks: a backlog task may have no owner. An unowned task never notifies, as today
- [x] Moving to the backlog: "Move to backlog" in the card menu (roadmap and board cards) and in the
      task sheet, plus a Backlog target in the floating dock on the roadmap and the board. It works
      for any task the user can edit, whoever owns it. It shows the same confirmation as "Move to my
      board…" but says the task leaves its phase or board, and its sub-tasks go with it. The
      owner is kept (no reassignment), since the backlog is shared. This is one undoable step, like
      the board moves
- [x] Reminder cleared and disabled: moving a task to the backlog clears its reminder and turns
      reminders off for it. The reminder field in the task sheet is shown disabled, with the text
      "Backlog tasks have no reminder", and no notification is sent for it. Moving the task out
      of the backlog leaves the reminder off until it is set again. Undo restores the old reminder
      and its state
- [x] Leaving the backlog: "Move to my board…" and "Move to roadmap…" (which picks a project and
      phase, as on the board) are offered on backlog cards and in the task sheet. Moving out
      keeps the task's tags and sub-tasks, and it stays without a reminder. "Move to my board…"
      reassigns the task to the user, as on the board; "Move to roadmap…" keeps the owner
- [x] Pin from the backlog: pinning a backlog task assigns it to the signed-in user and sets the
      pinned flag, in one undoable step. The task stays in the backlog and keeps its reminder off,
      and it appears in the user's Pinned list. It is not moved to their board
- [x] Same actions in both places: Pin, Delegate, Eliminate, Backlog, Move to my board and Move to
      roadmap are offered on the card menu and in the task sheet
- [x] Filters: the tag, member and completion filters work in the backlog
- [x] Tests: Pin, Delegate and Eliminate each as one undoable step;
      moving from the roadmap and from the board clears and disables the reminder; a backlog task
      never notifies, including unowned ones; the reminder field is disabled in the sheet; undo
      restores the reminder; sub-tasks move with the task; moving out keeps tags and sub-tasks
      (owner kept for "Move to roadmap…"); pinning from the backlog keeps the task in the backlog with the flag and owner set;
      the grid order is saved for the workspace and survives reload; another user sees the same
      backlog and order

**Deliverable**: The workspace has one shared backlog in the sidebar, a
grid of unscheduled tasks that can be created in or moved into from the roadmap or the board.
Tasks in it lose their reminder, and any user can move them back out.

*Implementation notes.* Tasks have `is_pinned` and a nullable `owner_id`; the workspace's hidden
backlog project is one per database, enforced by a partial unique index. The backlog reuses the
hidden-project pattern from the
personal board: `backend/src/services/backlogService.ts` serves `GET /api/backlog`,
`POST /api/backlog/tasks`, `POST /api/backlog/reorder` and `POST /api/tasks/:id/move-to-backlog`,
and the frontend adds `BacklogPage` at `/backlog` with a wrapping card grid, shared order, filters
and the same task sheet and card-menu actions.

### Phase 6.45: Reordering sub-tasks (short, between Phases 6.4 and 6.5)

Sub-tasks have an order (`order_index`). This phase makes it editable in the card and in the
sub-task's sheet.

- [x] Drag within the parent: a sub-task row drags by a grip (shown on hover, like the card's) and
      drops before or after another sub-task of the same task, with the usual drop indicator.
      Cards keep their own order. New sub-tasks still go at the end
- [x] Move up and Move down: in the sub-task's "..." menu and in its task sheet, the two entries
      move it one place among its siblings and are disabled at either end. They appear in both
      places in the same change, as the card menu and the sheet must match
- [x] Saved order: the order is stored on the sub-task as today and is shared — every user sees
      the same order in the card and after a reload, like the cards' order. One reorder is one
      undoable step with no toast, as moving a card within a phase is, and it is allowed while the
      phase is blocked (only status changes are gated)
- [x] Wherever sub-tasks appear: reordering works on roadmap cards, personal board cards, backlog
      cards and in the sheet, and each list shows the saved order
- [x] Linked tasks: reordering the sub-tasks of a linked task reorders the shared list on both
      cards, as one undoable step
- [x] Later steps keep the order: duplicating a task copies its sub-tasks in their order, promoting
      one leaves the rest in order and contiguous, and deleting one does the same
- [x] Tests: a dropped sub-task lands between the right siblings, the order survives a reload and
      another user sees it; Move up / Move down in the menu and in the sheet, disabled at the ends;
      one reorder is one
      undo step, including on a linked task, where both cards follow; reordering works in a
      blocked phase; duplicate, promote and delete leave the remaining sub-tasks in order. The
      API cases are in `backend/tests/subtaskOrder.test.ts`; the frontend has no component tests,
      so its list logic (drop slot to index, Move up / Move down ends, the mirrored move on a
      linked card) is unit-tested in `phaseCanvas.test.ts` and the card, menu and sheet were
      checked in the browser
- [x] Promote fix: promoting a sub-task used to leave a gap in its former siblings' order; they
      now close it, keeping their order (`promoteTask` renumbers them in the same undo batch)

**Deliverable**: Sub-tasks can be dragged into the order they are done in, or moved with Move up /
Move down, from the card or the sheet, and everyone sees that order.

### Phase 6.5: Postgres (between Phases 6 and 7)

Postgres is the only database. Pre-1.0 databases are not supported, so nothing is converted: the
1.0 schema is written fresh for Postgres, and the app can run as several replicas.

- [x] Postgres only: there is no option to run on another database
- [x] Connection: the backend uses postgres.js with a connection pool, configured by
      `DATABASE_URL` (pool size from `DATABASE_POOL_SIZE`, default 10). In production the server
      refuses to start, with a clear message, if `DATABASE_URL` is missing or the database can't
      be reached
- [x] 1.0 schema: a single Postgres `001_init.sql` using native types: identity columns,
      `boolean`, `timestamptz` for timestamps and `date` for calendar dates, `citext`, and
      `RETURNING` to read new ids. Dates and timestamps reach the code as ISO strings. The
      migration runner (`schema_migrations`, one
      transaction per file) stays for post-1.0 migrations. Existing development data is not
      carried over; the seed script rebuilds a sample database. *(Also: `jsonb` for audit
      snapshots and notification payloads, `timestamp` for reminders (a wall-clock time in the
      workspace zone, read as `YYYY-MM-DDTHH:mm`), and a migration advisory lock so replicas
      starting together apply each file once.)*
- [x] Async data access: every service and route awaits its queries. Transactions use
      `sql.begin(async (tx) => ...)`, and nested service calls inside a transaction use that
      transaction's connection
- [x] Concurrent writes: requests can interleave, so read-then-write paths lock the rows they
      change (`SELECT ... FOR UPDATE`) or retry on serialization failure. This covers task and
      phase reordering, moving tasks and projects, phase shifts and their cascades, undo, and
      linked tasks. One action is still one transaction and one `audit_log` batch, so a single
      undo still reverts it. *(Done both ways: every write action is a SERIALIZABLE
      transaction retried on a serialization failure or deadlock, with all its reads inside, and
      sibling lists, phase lists, the backlog order and the project row being edited are locked
      `FOR UPDATE`. First uses of the backlog and a personal board insert with `ON CONFLICT`.)*
- [x] Several replicas: the reminder job and the expired-session purge each run on only one
      instance at a time, using a Postgres advisory lock. The login and registration rate limit
      stays in memory, so it applies per instance
- [x] Backups: backups are Postgres's job: `pg_dump` in the deployment guide, or the hosting
      provider's own. The app has no backup schedule of its own. Phase 7's backup/restore drill
      uses `pg_dump` / `pg_restore`
- [x] Docker: both Compose files have a `postgres` service (pinned major version, named volume
      `postgres-data`, health check) that the app waits for. `.env.example` has
      `DATABASE_URL`, and `npm run dev` uses the Compose database
- [x] Docs: this plan (§3 architecture, technology decisions and deployment,
      §4.2 DDL, §10 risks, §12 cloud sync) and the README describe Postgres
- [x] Tests: the suite runs on PGlite in-process with a fresh database per test file, and CI also
      runs it against a real Postgres service. Tests cover: startup failure without a database, the 1.0 schema's
      constraints and cascades, two concurrent moves or reorders of the same tasks giving a
      consistent order, the advisory lock letting only one instance run the reminder job, and the
      ISO date strings round-tripping unchanged

**Deliverable**: Powerscape runs on Postgres only, with a single 1.0 schema, and can run as more
than one replica behind a load balancer.

### Phase 6.55: Due, overdue and assignment notifications (short, between Phases 6.5 and 7)

Tasks with a reminder only told their owner when the reminder time arrived. They now also warn
beforehand and when late, subscribers hear about them too, and being added to a task notifies you.

- [x] Almost due, due and overdue: the reminder job sends `task_due_soon`, `task_reminder` and
      `task_overdue` once each per task, person and reminder value (changing the reminder arms
      them again), to the owner and the task's effective subscribers
- [x] Added to a task: creating a task for someone else notifies them (`task_delegated`, as
      reassigning already did), and subscribing someone to a task, or taking an exclusion off,
      notifies them (`task_subscribed`); never the person who did it
- [x] Settings > Notifications: per user, switches for almost due, due, overdue, assigned to me
      and subscribed, plus how long before and after the reminder the first and last are sent
      (stored on the user as `notification_settings`; defaults all on, 24 hours)
- [x] Tests: each stage once at its time, re-arming, done tasks, subscribers and exclusions,
      per-user switches and lead times, settings validation, assignment on creation, subscription

**Deliverable**: Owners and subscribers are warned before a task is due, when it is, and when it
is late, and anyone given or subscribed to a task is told, all configurable per user.

### Phase 6.6: Horizontal and vertical phase layouts (between Phases 6.55 and 7)

The focus view always lays phases out as columns, which leaves tall or narrow windows with cramped
columns and unused height. A three-way layout choice lets each viewer transpose it: phases stay
across in Horizontal, or stack as rows in Vertical with their tasks running left to right. Both
layouts offer the same actions.

- [x] Layout toggle: a three-way Auto / Horizontal / Vertical control sits beside "Collapse
      sub-tasks" in the phase canvas toolbar, so the project focus view and My board both get it
      (the shared backlog has no phases and is unchanged). It is a segmented `radiogroup` with
      arrow-key/Home/End support and the current mode marked; **Vertical is the default** (familiar
      from other project and task tools), Auto is only ever the user's own choice, and the choice is
      remembered per user in this browser (like the roadmap's move lock), starting at Vertical when
      storage is unavailable. The whole toolbar gives the Kanban filters priority for the width:
      on a canvas narrower than 900 px it collapses into one "…" overflow menu carrying the same
      actions (including the mark for the current mode), and reappears as the pill when there's
      room again. Switching layouts animates like the Phases ↔ Details tabs: the
      current layout lifts away and the next rises into place, with reduced motion falling back to
      a short cross-fade. The leaving subtree keeps its own layout while it fades (a pinned
      context scope, so chains and cards don't morph into the new layout mid-fade), and the
      dependency chains fade in only after the phases and cards have risen in. *(Built in
      `8557795` and `1edf33e`; the state lives in `usePhaseLayout` in `frontend/src/lib/phaseLayout.ts`.)*
- [x] Auto: lands on Horizontal when the window is at least as wide as it is tall (a square
      window too) and on Vertical when it is taller than wide, and follows resize and orientation
      changes while Auto is selected. It measures the window, not the panel, and a locked
      Horizontal or Vertical is never overridden by a resize. *(`autoLayout` / `resolveLayout`;
      the reversed rule from `c8a5c11` is fixed.)*
- [x] Horizontal: today's layout, unchanged — phases as columns left to right under the date ruler,
      each phase's tasks stacked top to bottom inside its column.
- [x] Vertical: phases as full-width rows in phase order from the top. Each row keeps its header
      (name, dates, progress, blocked/behind state, actions) and shows its cards in one
      left-to-right strip that scrolls sideways, with the card that was topmost in Horizontal at the
      far left and the rest in the same order. Sub-tasks stay stacked inside their card,
      "Add task" sits at the end of the strip, and the add-phase control sits
      below the last row (right of the last column in Horizontal). It is one column-width strip in
    both layouts — 280 px, never the full row width — and slimmer in Vertical (h-12), so it
    reserves no empty band of height there.
- [x] Reordering and moving work in both layouts: a dragged phase shows its insertion line above or
      below rows (left or right of columns) from the pointer's Y (or X) position, and a dragged task
      lands at the card whose left-to-right midpoint it passes within that phase; the phase menu
      says Move up / Move down in Vertical instead of Move left / Move right. With filters on, the
      drop still maps back to the full card order. *(Implemented in `8557795`; `taskSlot`,
      `phaseSlot`, `phaseMoveLabels` and the filtered-order mapping are covered by
      `phaseLayout.test.ts`.)*
- [x] The rest of the canvas works the same in Vertical: the date ruler stays a horizontal date axis
      (it is the project's timeline, not the phase list) and clicking a bar, or a notification's
      phase, scrolls its row into view; phase dependency chains (handle, arrows, blocked/waiting
      badges), Schedule and rename dialogs, collapsed sub-tasks, the task sheet beside the canvas
      and the task dock keep working. *(Implemented in `8557795` and `1edf33e`: `focusPhase` uses
      `scrollIntoView`, and the chain overlay routes rows with `routeLinkVertical`. Not yet checked
      by hand in a browser.)*
- [x] Read-only views keep the toggle (viewers, archived projects, mobile), even though dragging and
      moving are disabled there; they open in Vertical like everyone else, and a phase's cards stay a
      sideways strip that can be scrolled without dragging. *(`CanvasActionsMenu` always includes
      `LayoutToggle`; only Schedule and Add phase depend on `canEdit`.)*
- [x] Tests: the auto rule (wide → Horizontal, tall → Vertical, resize re-evaluating only in Auto),
      the Vertical default and an invalid or unavailable store falling back to Vertical, the choice
      remembered per user, the toggle working without edit rights in the project view and on My
      board, card order left to right matching the phase's task order, task drop slots from X
      midpoints and phase slots from Y midpoints (including with filters) and the up/down menu
      labels (`phaseLayout.test.ts`, `PhaseLayout.test.tsx`). Browser checks of both layouts for
      dragging, dependency chains, ruler focus, add phase and the Auto switch as the window changes
      shape move to Phase 7's E2E suite.

**Findings (2026-11-12).** The reversed Auto rule is fixed and the default is Vertical, by the
user's choice: Auto is unfamiliar to people coming from other project tools, so it is an
intentional opt-in rather than the starting point. Not yet checked by hand in a browser.

**Deliverable**: Each viewer can show a project's phases as vertical rows (the default) or
horizontal columns, or opt in to letting the window's shape choose, with every phase and task
action working the same in both, and the choice remembered in their browser.

---

### Phase 6.7: Linked sub-tasks: links between tasks (short, between Phases 6.6 and 7)

A link joins any two top-level tasks in the same board: they stay ordinary, separate cards, and
only their sub-task list is shared.

- [x] Create linked sub-task: any top-level task has a "Link sub-tasks..." action in its card
      menu and in its task sheet (the two must match). It opens a linking menu
- [x] Linking menu: lists the other top-level tasks on the same board, searchable by title, each
      row showing its title, phase, owner and sub-task count. The board is the project for a
      project task, My board for a personal-board task and the backlog for a backlog task. Tasks
      already linked to this one are not offered. Sub-tasks and tasks of other boards are not
      listed
- [x] Link semantics: linked tasks stay separate cards, in any phase, with their own title,
      owner, status, tags and reminder, and move independently. They share one sub-task list:
      adding, renaming, reordering or deleting a sub-task in one does the same in the other, and
      each task ticks its own status per sub-task. A card shows a small link badge; hovering or
      clicking it names the linked task and opens it. A task is linked to at most one other task
- [x] Existing sub-tasks: when the chosen task has no sub-tasks, or neither has any, the link is
      made at once. When the chosen task already has sub-tasks (and this one does), a prompt
      offers **Merge**, **Overwrite** or **Cancel**. Merge combines both lists into one shared
      list, this task's sub-tasks first and then the chosen task's in their order. Overwrite
      deletes the chosen task's own sub-tasks and replaces them with this task's. Cancel changes
      nothing. The prompt previews both lists by title and the shared list each choice would
      leave (Merge or Overwrite, switchable), with the sub-tasks Overwrite deletes struck through. Statuses shown on greyed-out,
      read-only toggles. The chosen task is the destination: after Merge or Overwrite every
      sub-task on it is open (To do), while this task keeps the statuses of its own sub-tasks and
      receives the chosen task's as open copies If only the chosen task has sub-tasks, this task takes them with no prompt
- [x] Unlink: "Unlink sub-tasks" in the card menu and the task sheet (again matching) splits the
      pair, each task keeping its own copy of the list with its own status. Deleting or moving one
      task off the board unlinks it first; the other keeps its sub-tasks
- [x] Wherever tasks appear: filters judge each task on its own card, progress counts each task
      and sub-task once as today, promoting a sub-task of a linked task stays blocked until it is
      unlinked, and sub-task reordering (Phase 6.45) follows the shared list on both cards
- [x] Undo and audit: linking (with a merge or overwrite), unlinking and each shared edit are one
      undoable batch, with activity entries naming both tasks
- [x] Tests: the linking menu's scope per board, search and exclusion of
      already linked tasks; link with no, one-sided and two-sided sub-tasks; Merge order,
      Overwrite and Cancel; mirrored add, rename, reorder and delete with per-task ticks; unlink,
      delete and move of a linked task; the card menu and sheet matching; and undo of each step.
      API cases in `backend/tests/linkedSubtasks.test.ts`; the frontend
      has no component tests, so its pure logic is unit-tested and the menu, dialog, conflict prompt,
      badge and unlink were checked in the browser on the backlog (Overwrite, roadmap and My board
      not yet checked by hand)

**Deliverable**: Any task can be linked to another task on the same board from its menu or
sheet, sharing one sub-task list while staying a separate card, with Merge, Overwrite or Cancel
when both already have sub-tasks.

---

### Phase 6.8: The Archived page (short, between Phases 6.7 and 7)

Archived projects and tasks get a place of their own, from where they can be restored or deleted
for good. Projects were already archived (status `archived`); tasks had only Eliminate, which
deletes at once, so tasks gain an archive state.

- [x] Archive a task: **Archive task** in the card's "..." menu and in the task sheet (the two
      match; top-level tasks only, for editors). The task and its sub-tasks leave their board, the
      phase's progress, Pinned, search, the overview and reminders, and keep everything else
      (tags, owner, attachments). It is one undoable batch with an Undo toast. A linked task is
      unlinked first, as with Eliminate. Stored as `tasks.archived_at` (migration 006); every
      board, count and reminder query skips archived tasks
- [x] Archived page: a sidebar page, **Archived**, between Team and Settings, reached with `g`
      then `a`. It lists archived projects (name, when archived, task count) and archived tasks
      (where they lived, status, sub-tasks, owner, when archived), newest first. Archived
      projects' own tasks stay inside the project
- [x] Restore: puts a project back to Active, or a task back at the end of its phase with its
      sub-tasks. Anyone who can edit a task may restore it; restoring a project needs a project
      admin
- [x] Delete permanently: after a confirmation that says it cannot be undone. A project (with its
      phases, tasks and links) can only be deleted once archived, by a project admin or system
      admin. A task (with its sub-tasks) only once archived, by a project admin; on My board and
      the shared backlog, by whoever can edit it
- [x] Tests: `backend/tests/archive.test.ts` covers archive and restore (order, sub-tasks, off the
      board and the task list), double and sub-task archive, permanent delete of tasks and projects
      with their children, and the permission split; the shortcut chord is in
      `frontend/src/lib/shortcuts.test.ts`. The page, restore and delete were exercised in the
      browser against the dev server with a throwaway backlog task

**Deliverable**: Archived projects and tasks can be reviewed on one page, restored, or removed
permanently.

---

### Phase 6.9: The Profile page and the accent colour (short, between Phases 6.8 and 7)

The signed-in user's badge in the header becomes a link, and personal settings get a page of their
own, starting with the profile accent colour.

- [x] Profile page: `/profile`, opened by clicking the avatar-and-name badge at the right of the
      header; sign-out stays its own button there. An ✕ at the page's top-right corner, or Escape,
      takes the user back to where they came from (the roadmap if the page was opened directly).
      It is not a sidebar page, so the sidebar links and the `g` chord keys are unchanged
- [x] Profile accent colour: a swatch from the tag palette, saved straight to the account through
      `PATCH /api/auth/me` (`accentColor` in the shared `profileUpdateSchema`), with a Reset to the
      default indigo. Stored as `users.accent_color` (migration 007) — a `#rrggbb` hex, checked in
      the database; `UserDTO.accentColor` carries it to the app
- [x] Shown on the avatar: the disc is a light wash of the colour and the initial is that colour
      mixed toward the surface's ink — white in the dark theme, black in the light one — so every
      selectable colour stays legible in both themes; on the header badge and as a large preview
      on the page. A project-coloured header keeps its legibility override (`[data-accent-avatar]`
      in index.css). Buttons stay legible by picking their text with `contrastText` (`--on-accent`)
- [x] My board wears the accent: a personal canvas sets `projectColor` to the user's accent colour
      (the card header bands), and wraps the view in a `project-accent` scope — the mechanism the
      project focus view uses for its colour — so the selected card's glow, the task sheet's
      divider, primary buttons like Save, focus rings and form ticks all read in the accent too
      (the roadmap keeps each project's colour; the shared backlog stays untinted)
- [x] Tests: `backend/tests/auth.test.ts` covers the default, saving, per-user isolation and
      rejecting a non-hex; `frontend/src/lib/pageTab.test.ts` maps `/profile` to its own tab

**Deliverable**: a personal settings page exists, reached from the user's badge, and the profile
colour can be changed and is seen on the avatar at once.

---

### Phase 6.10: Email delivery: invitations and password reset (short, between Phases 6.9 and 7)

Until now an invitation is only a link the admin copies and sends by hand, and there is no way to
recover a password. This phase adds outbound email, used for both: invitations are emailed, and a
user's password can be reset through an emailed link. Email stays optional, so a deployment with
no mail server behaves as it does today. Users can also change their own password from the Profile
page, which needs no mail.

- [x] Mail service: `services/mailService.ts` with one transport-agnostic interface
      (`sendInvitation`, `sendPasswordReset`), implemented over SMTP with `nodemailer`. Tests and
      development swap in a recording transport. Mail is sent after the database transaction
      commits, never inside it, and the links it carries are never logged
- [x] Mail configuration: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`
      and `MAIL_FROM` in `config.ts`, `.env.example`, `docker-compose.yml` and
      `docker-compose.prod.yml`. All optional: with `SMTP_HOST` and `MAIL_FROM` unset, mail is
      disabled and the app keeps the copy-the-link behaviour; a half-set configuration stops the
      app at startup with a clear message. Links are built from `PUBLIC_URL`
- [x] Emailed invitations: `POST /api/invitations` emails the link to the invitee once the
      invitation is stored. The mail says who invited them, the role and when the link expires
      (7 days). The response gains `emailSent` (and `emailError` when it failed); a send failure
      never rolls back the invitation or blocks the admin, who still gets `inviteUrl` to copy
- [x] Resend: a Resend action on each pending invitation (Settings → Team) issues a new token,
      invalidates the old link and emails it again; the existing re-invite behaviour (a new
      invitation for the same address replaces the pending one) is kept. The raw token is never
      stored, so a resend always means a new link (`POST /api/invitations/:id/resend`; the
      original expiry is kept, and the mail names the link's real expiry date)
- [x] Settings invitation form: shows "Invitation sent to …" when `emailSent` is true and keeps
      the copy-link box when it is false or mail is disabled; `InvitationDTO` and the create
      response are extended in `@powerscape/shared` (the create/resend response
      `InvitationCreatedDTO` carries `emailSent`/`emailError`; the list row itself is unchanged)
- [x] Password reset by an admin: a "Send password reset" action on a user in Settings → Team
      (`POST /api/users/:id/password-reset`, system admin). It emails the user a reset link. When
      mail is disabled the admin is shown the link to pass on instead, as with invitations
- [x] Password reset by the user: a "Forgot password?" link on the login page opens a form for an
      email address (`POST /api/auth/password-reset`). The answer is always the same
      ("If that address has an account, we've sent a link"), whether or not the account exists,
      and takes the same time, so it never reveals which emails have accounts. Hidden while mail
      is disabled (`mailEnabled` on `GET /api/config` says whether this instance can mail)
- [x] Reset link: `/reset/:token` shows a new-password form (`POST /api/auth/password-reset/:token`)
      that applies the same password rules as registration (minimum length 12, common-password
      list). The token is random, stored only as a hash, single-use and expires after 1 hour;
      asking for another link invalidates earlier ones. A successful reset deletes all the user's
      sessions, signs them in nowhere and sends them to the login page
- [x] Change password from the Profile page: a "Change password" section on `/profile` with fields
      for the current password, the new password and a confirmation
      (`POST /api/auth/me/password`, signed-in user). The current password must be typed and
      verified first; a wrong one is refused with "Current password is incorrect" and counts
      towards the same per-account throttle as login. The new password follows the registration
      rules and must differ from the current one. On success the user's other sessions are
      deleted and the current one is kept, so they stay signed in on this device. It works with
      mail disabled, and accounts with no password (Phase 8's SSO-only users) don't see it
- [x] Reset storage: migration for a `password_resets` table (hashed token, user, expiry, used
      time), cleaned up by the existing expired-session purge. Per the pre-1.0 rule it is folded
      into the fresh 1.0 schema rather than shipped as an upgrade step
- [x] Abuse limits: the reset request endpoint is rate-limited per IP and per address (the same
      throttle as login), and a user gets at most one reset mail per few minutes. Accounts with
      no password (Phase 8's SSO-only users) are skipped without any visible difference
- [x] Mail content: plain-text and simple HTML bodies, an app-name subject, no tracking, and a
      note that the message can be ignored if it wasn't requested. A deployment guide section
      covers choosing a provider, SPF, DKIM and DMARC for the sender domain, and allowing the
      SMTP host through the network policy
- [x] Tests: `backend/tests/mail.test.ts` with a recording transport covers an invitation mailed,
      mail disabled, a failed send that still returns the invitation, resend invalidating the old
      token, and a half-set configuration being refused at startup; `auth.test.ts` covers a password
      change (wrong current password refused and throttled, new password rules, same password
      refused, other sessions deleted and the current one kept), an
      unknown address answering identically, a valid reset, an expired, reused and superseded
      token, the password rules, sessions being deleted, the rate limit, and the admin-triggered
      reset being refused to non-admins; the Settings and login forms cover both the sent and the
      copy-link states

**Deliverable**: with an SMTP server configured, invitations arrive by email and can be resent,
a signed-in user can change their own password from the Profile page after confirming the
current one, and a user who forgot their password can reset it from the login page or have an admin
send them a link; without one, everything still works through copied links.

*Implementation notes (2026-11-12).* `config.ts` exposes `loadMailSettings` / a `MailSettings` type;
the app's `Config.mail` is null when mail is off, and `loadMailSettings` throws for a half-set
configuration (only `SMTP_HOST`/`SMTP_PASSWORD`-without-user etc.), which `server.ts` catches and
refuses to start. `mailService.ts` is transport-agnostic (`MailTransport`); `smtpTransport` uses
nodemailer, `recordingTransport` and `disabledMailService` stand in for tests and mail-off
deployments. Reset tokens live in `password_resets` (folded into `001_init.sql`, so a pre-existing
development database must be rebuilt to pick it up); the expired-session purge clears them. The
forgot-password mail is sent after the response and an unknown address still spends a bcrypt
comparison, so the answer's timing is not an oracle. The Profile change-password card is hidden for
accounts where `UserDTO.hasPassword` is false (SSO-only, Phase 8). The reset request endpoint is
limited per IP by Fastify (as login) and per address by `ResetMailThrottle`. The invitation
create/resend endpoint and the admin password-reset endpoint report `emailSent` / `emailError`, and
the admin reset also returns `resetUrl` for hand-off when mail cannot go out.

---

### Phase 6.11: Visible horizontal scrollbars and a half-year zoom (short, between Phases 6.10 and 7)

Both gaps are about reading a roadmap you can't scroll sideways in: a lot of mice have a wheel that
scrolls vertically only, so a surface whose only sideways control is a horizontal wheel gesture is
hard to move, and the coarsest zoom (Quarter) still leaves a multi-year roadmap off-screen. This
phase gives every sideways scroller a scrollbar you can grab, and adds a half-year scale above
Quarter.

- [x] Visible horizontal scrollbar: every surface that scrolls sideways keeps a real, always-visible
       horizontal scrollbar rather than only the OS overlay that appears while you scroll and then
       hides — so someone with a two-button mouse, or no wheel at all, can grab the thumb and drag
       it. Covered are the roadmap canvas (`[data-timeline-scroll]` in `TimelineView.tsx`), the
       per-phase card strip in Vertical layout (`PhaseLane.tsx`, `overflow-x-auto`), and — my
       extension of the brief, since the same rule applies — the phase canvas's column scroller in
       Horizontal (`PhaseCanvas.tsx`), which My board shares. The shared backlog is horizontal-only
       (it pins `layout: "horizontal"`), so it gets the column-scroller case and has no row strips.
       Nothing else changes behaviour: no vertical bar is added where none is needed, and surfaces
       that fit are left alone.
- [x] One shared style for all of them: a `@layer components` utility in `styles/index.css`
       (e.g. `.h-scroll`) applied to those scrollers rather than per-component rules, using
       `scrollbar-width: thin` and `scrollbar-color` for Firefox and Chromium on Windows/Linux and a
       themed `::-webkit-scrollbar { height: 10px }` with track and thumb colours for Safari and
       Chromium on macOS, where this is what makes the bar persistent instead of an overlay. Both
       themes are legible (a `[data-theme="light"]` variant), the thumb has a visible hover and
       pressed state, and `prefers-reduced-motion` is respected (no smooth-scroll surprises).
- [x] It costs no layout: the bar sits in the scroller's own padding (`pb-3` on the Horizontal
       canvas, `pb-4` on the Vertical strip, the roadmap canvas's bottom edge), so nothing shifts
       when it appears and it never covers the roadmap's date ruler, the project-label column, the
       phase headers, the drop insertion lines or the task dock. A drag on the thumb is not a card
       drag and never starts a project move; the move lock is unaffected.
- [x] Keyboard and the existing ways still work: the roadmap canvas and a Vertical card strip are
       focusable and move sideways with Left/Right (and Page Up/Page Down on the canvas) without
       stealing focus from the cards, and the "Today" button, clicking a ruler band, `focusPhase`'s
       `scrollIntoView` and the drag-to-scroll near an edge behave as they do today.
- [x] Half-year zoom: a fourth option in the roadmap's Zoom pill, the coarsest of the four
       (week · month · quarter · half-year), so a two- or three-year roadmap fits on one screen.
       `Zoom` gains `"half"` in `frontend/src/lib/timelineScale.ts` and `PX_PER_DAY.half = 1.8`,
       chosen so a band is about the same width as a quarter's today (a quarter is 3.5 px/day and
       ≈320 px wide; a half-year at 1.8 px/day is ≈328 px). The pill keeps the shared
       `PILL_GROUP`/`PILL_ITEM` style, the `radiogroup` role and the existing wrap-on-narrow
       behaviour that AGENTS.md's header rules ask for, and is labelled "Half-year" — a small
       label map, since the pill currently renders the raw value through `capitalize` and "Half"
       reads badly.
- [x] Its ruler: major bands are half-years, labelled `H1 2026` / `H2 2026` on the Jan 1 and Jul 1
       boundaries, shaded alternately by the existing `bands()`; minor grid lines fall to the
       quarter starts labelled `Q1`–`Q4` (months would be ~54 px apart, unreadable here),
       and the "today" line and the project bars are drawn as at every other zoom. `computeRange`
       keeps its whole-month padding, and the bar's minimum width is unchanged so a two-week project
       is still grabbable at 1.8 px/day.
- [x] Behaviour around the new option: switching to or from Half-year keeps today in view as the
       other zoom changes do (the `useEffect` on `scale`), a project stays at the same dates across
       the switch, and the choice is not persisted — `zoom` stays session-only in `uiStore` like the
       other three, unlike the move lock.
- [x] Tests: extend `frontend/src/lib/timelineScale.test.ts` with the half-year ticks (major on Jan 1
       and Jul 1 labelled `H1`/`H2`, minor on quarter starts labelled `Q1`–`Q4`), the px-per-day
       ordering week > month > quarter > half, and `bands()` shading across a half-year boundary; a
       component test that the Zoom pill renders all four options in order, marks the selected one
       and switches scale on click. The scrollbars are visual and need a browser check on the
       roadmap and a project focus view and My board in both layouts and both themes: the bar is
       visible at rest, draggable, and covers nothing (still no `e2e/` suite, so this is manual).
       *(Done in `timelineScale.test.ts` and `ZoomPill.test.tsx`, including a range across a year
       boundary and bars keeping their dates across zoom switches. The scrollbar browser check
       moves to Phase 7's E2E suite.)*
       *(The automated cases are written and pass: `timelineScale.test.ts` gained the three half-year
       cases, and `ZoomPill.test.tsx` — the app's first component test, run in a jsdom environment
       with `@testing-library/react` (with `@testing-library/dom` and `jsdom`, now frontend
       devDependencies) — asserts the pill renders Week · Month · Quarter · Half-year in order,
       marks the selected one with `aria-checked`, and stores the click; 301 frontend tests pass.
       The scrollbars' browser check is still to be done by hand.)*

*Implementation notes (2026-11-12).* `.h-scroll` in `frontend/src/styles/index.css` (a
`@layer components` utility) sets `scrollbar-width: thin` and `scrollbar-color` — Firefox and
current Chromium, which draw a persistent standard bar once a colour is set — plus a 10 px
`::-webkit-scrollbar:horizontal` channel with a rounded 6 px thumb and hover and pressed states
(Safari and older Chromium on macOS, where those rules are what make the bar persistent instead
of an overlay). Colours read the theme's zinc variables, which light mode inverts, with a
`[data-theme="light"]` rule deepening the thumb; only `:horizontal` is styled, so no vertical bar
is added, and nothing sets `scroll-behavior`, so there is no smooth-scroll surprise for
`prefers-reduced-motion`. Applied to: `[data-timeline-scroll]` in `TimelineView.tsx`, which also
gains `pb-3`, `tabIndex={0}`, `role="region" aria-label="Roadmap timeline"`, and answers Left/Right
(a label column's width) and Page Up/Page Down (a screen of timeline) while the region itself —
never a bar or label inside it — has focus; the Horizontal branch of the phase canvas scroller in
`PhaseCanvas.tsx` (its `pb-3` hosts the bar); the Vertical card strip in `PhaseLane.tsx`
(focusable, Left/Right a card step, its `pb-4` hosts the bar); and the backlog grid wrapper — the
backlog builds its own scroller rather than reusing `PhaseCanvas`, so its sideways case is that
grid, which only overflows sideways on very narrow windows. The Zoom pill moved to its own
`ZoomPill.tsx` rendering `ZOOM_LEVELS`/`ZOOM_LABELS` from `timelineScale.ts` in place of the raw
value through `capitalize`; `Zoom` gained `"half"` at 1.8 px/day and `ticks()` breaks major bands
on the Jan 1 / Jul 1 boundaries (`H1 2026`) with minor lines at the quarter starts (`Q1`–`Q4`);
keep-today-in-view, bar dates and the session-only choice needed no change.

**Decisions (2026-11-12).** "Bi-annually" is taken as *twice a year* — half-year bands, coarser than
Quarter — rather than every two months or every two years, and the option is labelled "Half-year"
because "biannual" reads both ways in English. The visible bar is extended to the Horizontal column
scroller as well as the Vertical strips named in the brief. This plan has no §14 Decisions section,
so the entry is recorded here.

**Deliverable**: Anyone can scroll a roadmap or a board sideways by dragging a scrollbar that is
always there, without a horizontal wheel, and can zoom the roadmap out to half-year bands to see
years of projects at once.

---

### Phase 6.12: Search bar filters stay in the search bar (short, between Phases 6.11 and 7)

The search bar's filters narrow only the results the bar itself shows; picking one never changes
what a view displays. Filters add up — several members, tags, projects and phases can be active at
once — and each comes off individually.

- [x] Chips for the picker kinds: a member, tag, project or phase result can be filtered by. Each
      becomes a removable chip in the panel (with the tag's or project's colour), the chips of one
      kind combining with any (a task matching any selected member counts) and the kinds combining
      across (a task must match the members and the tags and the projects and the phases). The
      typed text combines with the chips too. The default list is tasks in scope — chips alone, with
      an empty box, list the tasks they match; a prefix asks for another kind instead, and an empty
      box with no filters shows nothing
- [x] Enter and clicks keep opening things: task, project and phase results navigate as before;
      member and tag results have no page, so they toggle their chip and the panel stays open.
      Picking a tag never filters a view, and a search filter never replaces a Kanban
      filter bar's own state
- [x] Tab on a highlighted member, tag, project or phase result toggles its chip (rows show the
      key, and "filtered" once on). The crumbs and Alt+0-3 switch scopes. Backtick takes off the filter applied last, like undoing the Tab,
      and works mid-typing; Backspace does the same with an empty box, and each chip's × takes it
      off; the picker groups stay listed while chips are on, so more can be added
- [x] Tag prefix: the search box asks for tags with `&urgent` (`#` is
      awkward to type on macOS keyboards); the panel's hint line, the box tooltip and the docs follow
- [x] Box emptied after a pick: applying a filter chip clears what was typed, its prefix included,
      so the next filter starts by typing its own prefix (`@`, `&`, `%` or `!`)
- [x] Chips clear when the panel closes: a search always starts fresh. Project and phase chips are
      hidden and ignored on the board and backlog scopes the way member chips always were on the
      board, and come back when the scope switches
- [x] API: GET /api/search takes `tags=`, `projects=` and `phases=` beside `owners=`, narrowing
      only the task results; the picker groups are returned unfiltered
- [x] Tests: the chip helpers, targets and scope rules in `search.test.ts`; the four filter params,
      their and/any combining and their scope rules in `personalBoard.test.ts`

**Deliverable**: Filtering in the search bar changes only the list under the search bar — many
members, tags, projects and phases at once, each removable — and every view keeps filtering by its
own controls alone.

---

### Phase 6.13: Email notifications (short, between Phases 6.12 and 7)

Notifications only reach people in the bell, so anyone not looking at the app misses them. This
phase lets every notification also go out by email through the Phase 6.10 mail service. It adds
an In-app and an Email switch per notification in Settings, and a master email switch on the
Profile page. It moves "Email notifications" out of §12's future extensions.

- [x] Two switches per row: each row of Settings > Notifications (still saved per user) gets an
      **In-app** and an **Email** switch side by side, replacing today's single checkbox, which
      becomes the In-app switch. The "Notify me before / after" hours apply to both channels. Each
      channel is independent: email is sent even when that row's In-app switch is off
- [x] Every notification can be emailed: besides today's five rows (Almost due, Due, Overdue
      (tasks, and phases of projects you manage), Assigned to me, Subscribed to a task), new rows
      cover the notifications that have no switch today. These are **Project started**,
      **Project completed**, **Project delayed** (auto-shift), **Phase can start**
      (`phase_unblocked`) and **Schedule conflict**. Each new row has both switches. Today's rows
      sit under a "Tasks" heading and the new ones under "Projects" *(nothing raises `project_schedule_conflict`
      yet, so its row has no effect until that notification is built)*
- [x] Master switch on the Profile page: one **Email notifications** switch. Off stops every
      email whatever the rows say, and the Email column in Settings is greyed out with "Email is
      off in your profile" and a link to it. On follows the rows. In-app notifications are never
      affected by it
- [x] Defaults on: for a user who has never changed anything, the master switch and every In-app
      and Email switch are on, the new milestone rows included. Users get emails as soon as the
      workspace has mail configured. Stored in `notification_settings` (per-row `email` flags,
      the new rows' in-app flags) and a new `email_notifications` user flag; missing keys
      resolve to on
- [x] Sent immediately: one email per notification, sent when the notification is raised (by a
      request or the reminder job), to the recipient's account address, after the transaction
      that raises it commits. Recipients are exactly the in-app recipients. A failed send is
      logged and not retried, and it never blocks or undoes the in-app notification. Deactivated
      users get nothing. With several replicas, only the process that raises a notification sends
      it, so nothing is mailed twice
- [x] Mail content: subject is the notification's title ("“Build” is overdue"), the body its
      detail line plus a link to the same place the bell opens (`PUBLIC_URL` + the in-app
      target). A footer links to Settings > Notifications to change what is emailed. Plain text and
      simple HTML, no tracking, as Phase 6.10's mails
- [x] No mail configured: when SMTP isn't set up (Phase 6.10), nothing is sent. The Email
      switches and the Profile master switch are shown disabled with "Email isn't set up for
      this workspace". The API tells the client whether mail is configured
- [x] Tests: settings default to all on and resolve missing keys to on; each row's In-app and
      Email switches are honoured independently for every notification type, milestones
      included; the master switch off sends no email and leaves in-app alone; one email per
      notification to exactly the in-app recipients, with the right subject and link; a failed
      send logs and keeps the in-app notification; a rolled-back action sends nothing; nothing is
      sent without mail configured, and the client is told so; the Settings rows and the Profile
      switch render, save, and grey out with the master off or no mail

**Deliverable**: Every notification can reach people by email as well as in the bell. Each user
chooses per notification with In-app and Email switches in Settings, and can turn all email off
from their Profile.

---

### Phase 6.14: Dragging tasks into and out of sub-tasks (short, between Phases 6.13 and 7)

Tasks and sub-tasks could only be converted one way, with "Make this a task" placing the promoted
sub-task after its parent, and sub-task rows could only be dragged within their own list (Phase
6.45). This phase lets a card be dropped into another card's sub-task list to become a sub-task,
and a sub-task row be dragged out onto a phase (or the backlog grid) to become a task there, on
the roadmap's focus view, the backlog and My board alike.

- [x] Task into sub-task: a card dropped on another card's sub-task area (any card of the same
      board, in any phase) becomes a sub-task of it at the slot under the pointer, with the usual
      drop line; a card with no sub-tasks (or folded ones) highlights and takes it at the end. It
      moves into its new parent's phase. A drop the card can't take (itself, a linked card) passes
      through, so a card dragged over its own sub-tasks still just moves
- [x] What it loses: In progress and Review become To do (Done stays Done), and its reminder, pin
      and own sub-tasks are dropped (sub-tasks are one level deep, so its sub-tasks are deleted).
      A confirmation lists exactly what will be lost before it happens; a task that loses
      nothing is converted straight away. It keeps its title, description, owner, tags and
      subscriber overrides. A Done parent that gains an open sub-task falls back to Review
- [x] Sub-task out to a task: a sub-task row dragged between cards of a phase (or onto the
      backlog grid) is promoted there, at that slot, instead of after its former parent
- [x] Sub-task to another task: a sub-task row dropped in another card's sub-task list moves
      there as it is;
      within its own list it is still reordered
- [x] Linked tasks: a linked card, and a sub-task mirrored in a linked partner's list, can't be
      nested or dragged out until unlinked (the drop is refused and the menu entries hidden).
      Nesting into a linked card mirrors the new sub-task into its partner's list, as adding one
      does
- [x] Menu and sheet: **Make sub-task of…** in a card's "..." menu and its task sheet, and
      **Move to another task…** in a sub-task's menu and sheet, open a searchable picker of the
      board's other top-level tasks (phase and sub-task count under each). This is the
      keyboard-accessible counterpart of the drags
- [x] One undoable batch each, with an Undo toast (`POST /api/tasks/:id/nest`, and
      `POST /api/tasks/:id/promote` with an optional `phaseId` and `orderIndex`)
- [x] Tests: nesting at a slot and appending, following the parent's phase, dropped status,
      reminder, pin and sub-tasks, Done kept and a Done parent reopened, moving a sub-task between
      lists, one undo restoring everything, mirroring into a linked parent, the refusals and
      editor access; promoting at a slot of the same or another phase; the client's nesting rules
      and confirmation text

**Deliverable**: Tasks and sub-tasks convert both ways by dragging, with a picker as the keyboard
fallback and a warning before anything is lost.

---

### Phase 6.15: Activity logs for tasks and projects (short, between Phases 6.14 and 7)

Every change is already written to `audit_log` for undo, but nobody can see that history. This
phase shows it as a read-only activity log at the bottom of a task's expanded view and of a
project's Details tab, so people can see who changed what and when.

- [x] Task activity: an **Activity** section at the bottom of the task sheet (the task's expanded
      view, `TaskSheet.tsx`), below everything else, collapsed by default. Its header shows the
      entry count and the latest change ("Activity · 12 · Sam moved it to Review 2h ago"); opening
      it lists entries newest first. Each entry is the person's avatar and name, a one-line
      sentence and a relative time with the exact time on hover. Whether it is open is
      remembered per user for the session, not per task. Sub-tasks get the same section in their
      own sheet
- [x] What a task logs: every change, each as its own sentence — created (and where), status,
      owner, start and due dates (old → new), phase and order moves (including between projects,
      the backlog and My board), tags added or removed, pinned or unpinned, reminder set or
      cleared, title and description edits (shown as "edited the title" / "edited the
      description", no diff), sub-tasks added, completed, reopened, reordered, nested and
      promoted (Phase 6.14), links made and removed, subscriber overrides, attachments, and
      archive and restore. Changes made for the task by the system (an auto-shift moving its
      dates, a reopened sub-task reopening it) name the action that caused them ("moved by
      Sam's shift of *Build*"). A sub-task's changes show in its own log and, as one summary
      line, in its parent's ("Sam completed sub-task *Write tests*")
- [x] Project activity: an **Activity** section at the bottom of the project's Details tab
      (`ProjectDetail.tsx`), laid out like the task's, open by default there since the tab is
      the project's details. It lists project-level changes — created, details (name,
      description, colour), status, dates and auto-shifts (with how many projects moved), pin
      state, members and roles, subscribers, project dependencies — and phase events: added,
      renamed, described, reordered, moved, dated, dependencies added or removed, unblocked, and
      removed. Task changes stay in each task's own log; an **Include tasks** switch adds them to
      the project feed, each line naming its task as a link that opens its sheet
- [x] Undone actions: an entry whose action was later undone stays in place, struck through and
      greyed, with "undone by Alex 5m ago". The undo itself is not a separate entry. Recorded by
      a new `audit_log.undone_by_batch` column (set on the original rows when their batch is
      undone); grouping and coalescing within a batch (`writeAudit`) are unchanged
- [x] One action, one entry: rows from one batch that touch the same task or project read as one
      entry ("Sam moved *Build* to Review and changed its due date to 14 Dec"), so a drag or a
      multi-field save doesn't spread over several lines
- [x] Gaps filled: any change listed above that doesn't yet write an `audit_log` row (for example
      tags, pins, reminders, links, attachments or members, if missing) starts writing one, so the
      log is complete from this phase on. Existing history shows too, as far back as the audit
      log goes; entries for deleted users show "Former member"
- [x] Who sees it: anyone who can see the task or project (viewers, subscribers, the owner of a
      My board task) sees its full log; there are no extra permissions. Archived tasks and
      projects keep their log, and restoring them shows it again
- [x] Read only: no comments, edits or deletes of entries; comments may come later as their own
      phase. Undo stays the toast's job; the log has no Undo button
- [x] Endpoints and paging: `GET /api/tasks/:id/activity` and `GET /api/projects/:id/activity`
      (`?includeTasks=1`) return entries already turned into display records (actor, kind, the
      changed fields' old and new values, undone state), newest first, 30 at a time with a
      **Show older** button; access checks match reading the task or project. The current
      `GET /api/audit` stays for undo's own use
- [x] Tests: each listed change writes an entry and reads back as the right sentence; a batch
      reads as one entry; an undone action is marked and keeps its place; system changes name
      their cause; a sub-task's change appears in its own log and as a summary in the parent's;
      the project log excludes task events unless asked; paging; access (a non-member is refused,
      a viewer and a subscriber can read); the section is collapsed by default on the task sheet,
      open on the Details tab, and remembers its state for the session

**Decisions (2026-11-12).** Agreed with the user: a task logs every change, with title and
description edits named but not diffed; the project log covers the project and its phases, with
tasks behind a switch; undone actions stay, marked as undone; the log is read-only, with no
comments. Assumed on the user's behalf: the project log is open by default on the Details tab
(the task log is collapsed, as asked); entries are 30 per page; older history from before this
phase is shown where the audit log has it. This plan has no §14 Decisions section, so the entry
is recorded here.

**Decisions (2026-11-13, built).** Made while building, on the user's behalf:
- *Schema*: migration 008 adds `audit_log.undone_by_batch` and `audit_log.undoes_batch`. An undo
  tags its own rows with `undoes_batch` (so they never show) and marks the original action's rows
  `undone_by_batch`; a redo clears it again. Undo batches from before this phase can't be told
  apart and show as ordinary entries. Compatible with a later nullable `audit_log.api_key_id`.
- *New audit rows*: `member_added` / `member_updated` / `member_removed` (entity
  `project_member`) and `attachment_added`, none undoable, written in their own batch. Every task
  write already went through `saveTask`. Tag snapshots now carry names and colours, and
  `project_start_extended` carries the end date. Nothing in the app removes attachments yet.
- *Display records*: built from the audit rows with no extra columns. A batch's primary action
  (the one any `cause` names) is chosen by rank — a phase deletion, a link, then the earliest
  ordinary row before clean-up, order-only and bookkeeping rows. Reorders show only when they are
  the action itself, so siblings renumbered by a drag get no entry. Tasks have no start date: the
  reminder is the due date. A sub-task moved to another parent reads as removed in the old
  parent's log. With Include tasks on, the project feed lists each task's own entries without the
  parents' sub-task summary lines.
- *Wording* (`activityText.ts` in shared, used by the UI and the backend tests): the action that
  caused a system change is the sentence's doer ("Sam's shift of *Build* changed its due date
  …"), keeping the actor first; done reads "completed it", leaving done "reopened it as …";
  dates read "14 Dec"; relative times use the bell's format. Status and role labels moved into
  shared so the app and the log use the same words.
- *UI*: the open states (task log collapsed, Details open) and the Include tasks switch live in
  the UI store per signed-in user, in memory only (one browser session). The header always
  fetches the first page, since it shows the count and the latest change. Paging uses an opaque
  cursor (`?before=`).

**Deliverable**: Every task and project has a readable history of who changed what and when, at
the bottom of the task sheet (collapsed) and of the project's Details tab, with undone actions
marked.

---

### Phase 6.16: MCP server and personal API keys (between Phases 6.15 and 7)

Powerscape can only be used through its own web app. This phase adds an MCP (Model Context
Protocol) server so an AI assistant or other MCP client can read and work with Powerscape on a
user's behalf, signed in with a personal API key the user creates on their Profile page. A key
can do what its user can do in the app, minus admin-level actions and anything that deletes:
tasks can be archived through MCP, never deleted.

- [x] Personal API keys: an **API keys** section on the Profile page lists the user's keys (name,
      the first characters of the key, created, last used, expiry) with **Create key** and
      **Revoke**. Creating asks for a name, an expiry (30, 90 or 365 days, or never; default
      90) and an optional **Read only** switch, then shows the full key once with a Copy button
      and the MCP endpoint URL; it can't be shown again. Keys are random 256-bit tokens with a
      `psk_` prefix, stored hashed like sessions. Each user manages only their own keys (at most
      20 active), and only from a signed-in browser session, never with a key. A system admin can
      revoke a user's keys from Team, as with sessions. Stored in a new `api_keys` table (`id`,
      `user_id`, `name`, `prefix`, `token_hash`, `read_only`, `created_at`, `last_used_at`,
      `expires_at`, `revoked_at`); endpoints `GET`/`POST /api/auth/me/api-keys` and
      `DELETE /api/auth/me/api-keys/:id` (revokes, keeping the row for the audit trail).
      *Migration `009_api_keys.sql`, `apiKeyService.ts`, the three endpoints and the admin's
      `DELETE /api/users/:id/api-keys`; the Profile's `ApiKeysSection.tsx` and Team's revoke.*
- [x] Key authentication: `Authorization: Bearer psk_...` is accepted only on the MCP endpoint,
      not on the REST API, and never sets a session cookie. A revoked, expired or unknown key, or
      one whose user is deactivated, gets 401. Permissions are read from the database on every
      call (§7.4), so role and membership changes apply at once. Calls are rate-limited per key,
      and `last_used_at` is updated at most once a minute.
      *`authenticateApiKey` and `API_KEY_RATE_LIMIT` (`middleware/apiKeyAuth.ts`) guard
      `POST /mcp`, which ignores the session cookie (a browser session alone gets 401, with
      `WWW-Authenticate: Bearer`); every tool call runs inside `runWithApiKey`
      (`services/requestContext.ts`), so audit rows record the key as `audit_log.api_key_id`.*
- [x] MCP endpoint: `POST /mcp` on the same server and port, using MCP's Streamable HTTP
      transport (stateless, JSON responses; no SSE stream needed), so it works behind the same
      Docker image and `PUBLIC_URL`. It exposes tools only, each with a JSON Schema built from
      the shared Zod schemas and a one-line description, and each a thin wrapper over the same
      service code the REST routes use, so validation, undo batches, auto-shift, notifications
      and emails behave exactly as in the app
      *Hand-rolled JSON-RPC 2.0 in `backend/src/mcp/` (`server.ts` the route, `protocol.ts`
      `initialize`/`ping`/`tools/list`/`tools/call` and batches, `registry.ts` the tool registry,
      `tools.ts` the list of tools). Protocol versions 2025-11-25, 2025-06-18, 2025-03-26 and
      2024-11-05; notifications get 202, `GET` and `DELETE /mcp` 405. A refusal (the app's
      `HttpError`) is an `isError` result with the app's message; anything unexpected is logged
      and reported as "Something went wrong".*
- [x] Same permissions as the user: every tool runs as the key's user and sees and changes only
      what that user can in the app (§4.1 Access rules: viewer, editor, project admin,
      subscriber, their own personal board, the shared backlog). A read-only key gets only the
      read tools. Nothing a key reaches is wider than its user's access, and a refused action
      returns the same message the app would show
      *Every tool calls the app's own service as the key's user (`tests/mcpTools.test.ts`,
      `tests/mcpWrite.test.ts`); a read-only key neither lists nor runs any write tool.*
- [x] No admin-level actions, even for admins: the MCP server has no tools for managing users,
      invitations, password resets, workspace settings or SSO, for managing a project's members,
      or for managing API keys, whatever the user's system or project role. It deletes nothing:
      no permanent delete of tasks, sub-tasks, phases or projects, no Eliminate, and no undo
      (which can delete what an action created). Tasks and projects are **archived** instead and
      can be restored, with the app's rules (top-level tasks for editors; projects for project
      admins). Removing a link between things (a tag from a task, a dependency, a subscriber
      override, an owner) is an edit and is allowed
      *`tests/mcpTools.test.ts` checks a system admin's `tools/list` against a denylist of names
      and patterns; `archive_task`, `restore_task`, `archive_project` and `restore_project` use the
      Archived page's services.*
- [x] Read tools: the signed-in user (`whoami`), projects (list with filters, and detail),
      phases with dates, progress, blocked state and dependencies, tasks (by project, phase,
      owner, tag or due status, with sub-tasks, tags, owner, dates and status), a single task,
      My board, the shared backlog, Pinned, the schedule calendar's items for a date range,
      search (the same as the Search HUD, with its scopes and filters), tags, project members and
      subscribers, notifications and the Archived page's lists. Lists are paged, and results use
      ids and names so a client can follow up
      *`backend/src/mcp/readTools.ts`: `whoami`, `list_projects`, `get_project`, `list_phases`,
      `list_tasks`, `get_task`, `get_my_board`, `get_backlog`, `list_pinned_tasks`,
      `list_schedule` (projects and phases overlapping the range, and task reminders in it),
      `search` (the Search HUD's own `GET /api/search` service), `list_tags`,
      `list_project_members`, `list_project_subscribers`, `list_task_subscribers`,
      `list_notifications` and `list_archived`. Project detail and member listing moved from the
      routes into `getProjectDetail` and `listProjectMembers` (`projectService.ts`), which both
      use.*
- [x] Activity logs: read tools for a task's and a project's activity log (Phase 6.15), backed by
      the same `GET /api/tasks/:id/activity` and `GET /api/projects/:id/activity` services. They
      return the same entries the app shows (actor, kind, the changed fields' old and new
      values, the batch, undone state and source), newest first and paged, with the project
      log's **Include tasks** option and an optional since/until date range. Access matches
      reading the task or project; a read-only key can use them. Entries for archived tasks and
      projects stay readable, as their logs do in the app
      *`get_task_activity` and `get_project_activity`, each entry with its sentence as `text`.
      The since/until range is in the services, so the REST logs take `?since=&until=` too (a
      `YYYY-MM-DD` date is a whole UTC day, or an ISO timestamp).*
- [x] Write tools: create and update projects; create, rename, reorder and move phases and add
      or remove phase dependencies; create and update tasks and sub-tasks (title, description,
      status, dates, owner, phase, order, reminder, pin), nest and promote them (Phase 6.14),
      set tags, link and unlink tasks, add and remove project dependencies, subscribers and task
      subscriber overrides; archive and restore tasks and projects; mark notifications read.
      Moves that can auto-shift other projects or phases come as a preview tool and an apply
      tool, and the apply is refused while the preview's conflicts remain, as in the app
      *`backend/src/mcp/writeTools.ts` (projects, phases, notifications) and `taskWriteTools.ts`:
      `create_project`, `update_project`, `archive_project`, `restore_project`,
      `preview_project_move`/`apply_project_move`, `add_project_dependency`,
      `remove_project_dependency`, `set_project_subscriber`, `remove_project_subscriber`,
      `create_phase`, `update_phase`, `reorder_phases`, `preview_phase_move`/`apply_phase_move`,
      `add_phase_dependency`, `remove_phase_dependency`, `create_task`, `update_task`,
      `update_tasks` (one change to several tasks), `nest_task`, `promote_task`, `set_task_tags`,
      `link_tasks`, `unlink_tasks`, `set_task_subscriber`, `remove_task_subscriber`,
      `archive_task`, `restore_task` and `mark_notifications_read`, each over the REST route's
      service. Project move previews find the shifted reminders by running the apply and rolling
      it back (`dryRun`); phase move previews use the app's own dry run.*
- [x] Project and phase dates only for owners and admins: through MCP, only the project's owner,
      a project admin or a system admin can change a project's or a phase's start or end date.
      This covers every tool that would change one, directly or through auto-shift: updating
      dates, moving a project or phase, creating a phase (which sets its dates) and adding a
      phase or project dependency that would shift dates. An editor can still call the preview
      tools and sees the same summary, but the apply is refused with a message naming who can
      make the change. Everything else an editor can do stays available, and in the app editors
      keep date edits as before (§4.1); this is a limit on MCP only. Task reminders are not
      project or phase dates: a user can set, change and clear the reminder on tasks they own
      (including on My board) without this rule or the approval below, and reminders moved by a
      permitted date change shift as in the app
      *`mcp/dateRules.ts`, enforced in `mcp/guard.ts`: every write runs in one transaction and the
      audit rows it wrote show any project or phase date it changed; unless the user is the
      project's owner, a project admin or a system admin, it rolls back with a 403 naming the
      owner. Previews report `canApply` and who can apply. The explicit `actualEndDate` counts too.*
- [x] Other users' tasks need a separate approval: a write tool call that would change any task
      or sub-task owned by another user (any field, its tags, links, nesting, subscriber
      overrides, archiving or restoring it, or reassigning its owner) is never applied on the
      first call. It changes nothing and returns a summary instead: the affected tasks grouped by
      owner (a count plus the first few titles per owner, so a bulk change reads as one summary,
      not one approval per task), what would change, and a `confirmation` token. The agent must
      show the summary to the user and wait for their reply; only a second call carrying the token
      applies the change. Every write tool's description says this, and that an approval given up
      front ("change Sam's tasks, no need to ask") does not count: the user approves the summary
      as a second step, never in the same prompt that asked for the change. The token is
      single-use, belongs to the key, expires after 10 minutes, and is tied to the exact change
      and set of tasks; if the call or the tasks' owners differ when it's used, it's refused and
      a fresh summary returned. Tasks the key's user owns and unowned tasks need no approval.
      Moves that only shift another user's task as a side effect (auto-shifting a phase or
      project) are not covered; the preview tool lists those tasks and their owners so the agent
      can mention them. This guards against accidents, not abuse: the server can't see the user's
      replies, so the user's access (above) stays the real limit
      *`mcp/approval.ts` and `mcp/guard.ts`: the call runs for real inside a transaction; the tasks
      it names plus every task row its audit rows changed (not new tasks, not neighbours only
      renumbered) that another user owns need a token, else it rolls back and returns the summary.
      Tokens live hashed in `mcp_confirmations` (migration `010_mcp_confirmations.sql`), bound to
      the key and a hash of the tool, its arguments and the affected tasks with their owners, and
      are used up in the same transaction as the change. The server's `initialize` instructions
      and every write tool's description state the rule.*
- [x] Attributed and auditable: every change is recorded in the audit log as the key's user, with
      the key stored on the rows (a new nullable `audit_log.api_key_id`), and shows in the
      activity logs (Phase 6.15): in the app's task and project logs every such entry carries
      an MCP badge whose tooltip (on hover or keyboard focus) names the key ("Made through MCP
      with the key “Claude desktop”"), and plain-text sentences (the log's collapsed header,
      the MCP activity tools) end "via *key name*" (e.g. "Sam moved it to Review via
      “Claude desktop”"). A revoked key's
      entries keep its name. MCP changes can be undone from the app with the usual Undo where the
      app offers it. Notifications and emails raised by MCP changes are the same as for the app
      *Every tool call runs inside `runWithApiKey`, so `audit_log.api_key_id` names the key and the
      activity entries carry `viaKey` (`McpBadge` in `ActivitySection.tsx`; the sentence drops its
      via text with `omitVia`); the write tools use the app's services, so their batches
      undo from the app and they notify as the app does (`tests/mcpWrite.test.ts`).*
- [x] Setup help: under the API keys list, a short how-to with the endpoint URL and a copyable
      MCP client config snippet (URL plus `Authorization` header); an HTTPS endpoint (the
      instance routed through a proxy) gets an `mcp-remote` bridge snippet instead, the key
      carried as `Bearer …` in an `AUTH_HEADER` env var so it is never split as an argument;
      the README and Phase 7's API docs describe the tools
      *`ApiKeysSection.tsx`'s how-to and `mcpConfigSnippet` (HTTPS picks the bridge); the
      README's "MCP server" section lists every tool and the rules, for Phase 7's API docs to
      build on.*
- [x] Tests: creating, listing and revoking keys, the key shown only once and stored hashed,
      the 20-key limit, keys managed only from a session; 401 for revoked, expired, unknown and
      deactivated-user keys and for a key used on the REST API; read-only keys refused every
      write tool; each tool limited to the user's access (viewer refused writes, a non-member
      sees nothing of a project, another user's board is invisible); no user, invitation,
      member, key, delete or undo tool exists, even for a system admin; archive and restore
      through MCP; move apply refused while conflicts remain; audit entries record the key and
      the activity logs show "via *key name*", also after the key is revoked; the activity tools
      return the app's entries (undone state, paging, Include tasks, date range) and refuse a
      task or project the user can't read; a write to another user's task or sub-task returns
      a summary grouped by owner and changes nothing; the token applies it once, and is refused
      when reused, expired, from another key, or used for a different change or after an owner
      changed; own and unowned tasks need no approval; an editor's project or phase date change,
      move, phase creation or date-shifting dependency refused (previews allowed) and the owner's,
      project admin's and system admin's accepted, while the same editor sets and clears
      reminders on their own tasks; move previews list other users' shifted tasks; the Profile
      section creates, copies and revokes keys
      *`tests/apiKeys.test.ts`, `mcp.test.ts`, `mcpTools.test.ts`, `mcpWrite.test.ts`,
      `mcpWriteApproval.test.ts` and `ApiKeysSection.test.tsx`.*

**Decisions (2026-11-12).** Taken on the user's behalf, to correct if wrong: keys belong to one
user and carry their permissions, with an optional read-only switch rather than finer scopes;
"admin-level" covers everything only a system admin or project admin can do to people
(users, invitations, members, settings, keys) plus every permanent delete, Eliminate and undo,
while other project-admin actions (project dependencies, subscribers, restoring a project) stay
available because they are part of working with projects; the server is built into the backend
over Streamable HTTP rather than shipped as a separate local stdio process; keys default to a
90-day expiry. This plan has no §14 Decisions section, so the entry is recorded here.
*(2026-11-13: changes to another user's tasks need the user's approval as a separate second step:
the first call returns a summary grouped by owner and a confirmation token, and only a second call
with the token applies it. Enforced by the token and the tool descriptions rather than MCP
elicitation, which the stateless transport doesn't support.)*
*(2026-11-13: through MCP, project and phase start and end dates can only be changed by the
project owner, a project admin or a system admin; editors keep date edits in the app. Users can
change reminders on their own tasks.)*
*(2026-11-13: moved after the activity logs, now Phase 6.15, so MCP can read them and its changes
appear in them as "via *key name*".)*
*(2026-11-16: an HTTPS endpoint — the instance detected as routed through a proxy — gets an
`mcp-remote` bridge snippet instead of the direct `type: "http"` one, so clients that only start
local servers can connect; the key travels as `Bearer …` in the `AUTH_HEADER` env var, referenced
as `Authorization:${AUTH_HEADER}` so it is never split as an argument.)*

**Deliverable**: A user can create a personal API key on their Profile page and connect an MCP
client to Powerscape, which can then read everything they can see, including task and project
activity logs, and make the same changes they could in the app, archiving instead of deleting,
with no admin actions, project and phase dates changed only by owners and admins, and other
users' tasks changed only after the user approves a summary of the change.

---

### Phase 6.17: Task comments and mentions (between Phases 6.16 and 7)

Tasks have a description and an activity log, but no way to talk about the work. This phase adds
comments to tasks and sub-tasks, lets a comment @mention people so they are told through the bell
and by email, and marks cards whose comments you haven't read with a small red dot.

- [x] Comments section: a **Comments** section in the task sheet (`TaskSheet.tsx`), directly above
      the **Activity** section (Phase 6.15), open by default. Its header shows the count
      ("Comments · 4"); comments are listed oldest first, each with the author's avatar and name,
      the text, and a relative time with the exact time on hover. A composer at the bottom of the
      list posts with the Post button or Cmd/Ctrl+Enter; Escape clears it. Sub-tasks get the same
      section in their own sheet; their comments stay on the sub-task and don't show in the parent
- [x] Comment text: plain text up to 5,000 characters, keeping line breaks, with URLs turned into
      links; no Markdown or attachments. Long threads show the latest 30 with **Show older**
- [x] Mentions: typing `@` in the composer opens a picker of the people who can see the task
      (project members and the task's effective subscribers; for a backlog task, every active
      user), filtered as you type and chosen with the arrow keys and Enter or a click. A mention
      reads as a chip with the person's name, stored as their user id so a later rename shows the
      new name; a deleted user's mention reads "Former member". People who can't see the task
      aren't offered, and a My board task, which only its owner sees, offers nobody
- [x] Edit and delete: authors can edit their own comments (shown "(edited)" with the edit time on
      hover) and delete them after a confirm; a project admin or system admin can delete anyone's.
      A deleted comment leaves "Comment deleted" in its place and keeps no text. Comments aren't
      undoable and aren't entries in the activity log; the Comments section is their record
- [x] Who can comment: anyone who can see the task, viewers and subscribers included, since a
      comment doesn't change the task. Archived tasks keep their comments, read only, with no
      composer; restoring the task brings the composer back
- [x] Mention notifications: a new `comment_mention` notification ("Sam mentioned you on
      “Build”", the comment's first line as its detail) to each person mentioned, never to the
      author, raised when the comment is posted. Editing a comment notifies only people newly
      mentioned by the edit; deleting it removes nothing already sent. Clicking it in the bell (or
      the email's link) opens the task sheet scrolled to the comment, briefly highlighted. Settings
      > Notifications gets a **Mentioned in a comment** row under "Tasks" with In-app and Email
      switches (Phase 6.13), both on by default and following the Profile master email switch
- [x] Unread comments: a comment is unread for you when someone else wrote it after you last
      opened that task's sheet. Opening the sheet marks all its comments read for you (a per-user,
      per-task read marker), and a mention notification is marked read with it. Comments written
      before you could see the task (before you joined the project or were subscribed) count as
      read, so joining a project doesn't light up every card
- [x] Red dot on cards: a card with unread comments shows a small red dot (about 6 px) just before
      its title, and a sub-task row with unread comments shows one before its own title; a
      sub-task's unread comments don't put a dot on its parent. It appears wherever task cards and
      sub-task rows are shown: a project's focus view, the backlog, My board and the pinned dock.
      The dot has an "Unread comments" label for screen readers and as a tooltip, so it never
      relies on colour alone
- [x] Red accent colours: the dot carries a thin ring in the card's surface colour so it stands
      off any background. When the colour around it is red — the user's accent colour on My
      board (Phase 6.9) or the project's colour elsewhere, when its hue is within about 25° of red
      (the palette's red `#ef4444`, rose `#f43f5e` and pink `#ec4899`) — the dot swaps to the
      theme's ink (white in the dark theme, near-black in the light one) with a red ring instead,
      so it is never lost against a red header band, glow or focus ring
- [x] Comment from the card: a **Comment…** entry in the task card's "..." menu (`TaskRow.tsx`)
      opens the task sheet with the composer focused; the sheet always has the composer, so the
      context-menu rule holds
- [x] Endpoints: `GET /api/tasks/:id/comments` (paged, `?before=`), `POST /api/tasks/:id/comments`
      (`body`, mentions parsed server-side from the stored tokens), `PATCH` and `DELETE
      /api/comments/:id`, and `POST /api/tasks/:id/comments/read`; access checks match reading the
      task. Task DTOs gain `commentCount` and `hasUnreadComments` for the current user. Stored in
      new `task_comments` (author, body, edited and deleted times), `comment_mentions` and
      `task_comment_reads` tables in one new migration
- [x] MCP: `list_task_comments` and `add_task_comment` tools (mentions by `userId`, limited to
      people who can see the task), so a key can read and post comments as its user; comments
      posted through MCP carry the "via *key name*" badge. No edit or delete tools, matching the
      no-deletes rule of Phase 6.16
- [x] Tests: posting, listing, paging and the oldest-first order; length limit and URL linking;
      the mention picker offers exactly the people who can see the task (members, subscribers,
      everyone for the backlog, nobody on My board); a mention notifies only the mentioned, never
      the author, honours the In-app and Email switches and the master switch, and an edit
      notifies only new mentions; edit and delete permissions for the author and admins, and the
      deleted placeholder; archived tasks are read only; read markers, unread state per user,
      older comments counting as read for new members, and opening the sheet clearing it; the dot
      renders in every card view and on sub-task rows, not on parents, with its label; the
      red-accent swap for red, rose and pink accents and project colours in both themes; the
      **Comment…** menu entry focuses the composer; the MCP tools and their access checks

**Decisions (2026-11-13).** Asked for by the user: comments with @mentions on tasks, notified in
the bell and by email, listed just above the activity log, and a red unread dot before a card's
title that stays visible with a red accent colour. Assumed on the user's behalf, to correct if
wrong: only mentions notify (the owner and subscribers aren't told of every comment); viewers and
subscribers can comment; comments are plain text with mention chips and links, no Markdown;
sub-tasks have their own comments and dots, not rolled up to the parent; opening the sheet marks
its comments read; comments from before you could see a task count as read; a red accent turns
the dot to the theme's ink with a red ring; deleted comments leave a placeholder; comments aren't
in the activity log and can't be undone; MCP can list and add comments but not edit or delete
them. This plan has no §14 Decisions section, so the entry is recorded here.

**Implementation notes (2026-11-13).**
- *Storage*: migration `011_task_comments.sql`. Mentions are stored in the body as `@[user:<id>]`
  tokens; the helpers that parse and render them are in `packages/shared/src/comments.ts`. The
  migration also adds `created_at` to `project_members` and `subscribers`; existing rows get the
  migration time as their join date.
- *Seen-since*: you can see a task from the earliest of your membership, your project
  subscription or (for a system admin) your account's creation. A backlog task counts from your
  account's creation. Comments posted before then count as read.
- *Deleting a task* deletes its comments, so undoing the delete doesn't bring them back.
- *Mentions in the composer*: the composer shows "@Name" and converts picked names to tokens on
  post. The picker opens on an `@` at the start of the text or after a space, so email addresses
  don't trigger it.
- *Escape in the composer*: with text, Escape clears the composer; when it is empty, Escape
  closes the sheet.
- *Red dot*: a colour counts as red when its hue is within 25° of 350°. This catches red, rose
  and pink but not orange. The pinned dock always uses the ink tone because of its red glow.
- *Comment… in the menu*: the entry appears only where the "..." menu does, which needs edit
  rights; viewers comment from the sheet.
- *MCP*: the `get_task` and `list_tasks` results don't include the comment fields.

**Deliverable**: People can discuss a task in comments just above its activity log, @mention
anyone who can see it so they are told in the bell and by email, and spot cards with comments
they haven't read by a red dot before the title that stays visible even with a red accent.

### Phase 6.18: Sub-task comments on the parent and task references (short, between Phases 6.17 and 7)

Phase 6.17 kept a sub-task's comments and unread dot to the sub-task itself, so a conversation
on a sub-task was easy to miss, especially with the card's sub-task list folded. This phase rolls
sub-task comments up to the parent's sheet and dot, and lets a comment point at another task with
a `!!` reference, the way `@` points at a person. It replaces 6.17's "comments stay on the
sub-task and don't show in the parent" and "a sub-task's unread comments don't put a dot on its
parent".

- [x] Parent dot: a task card's dot before its title also shows when any of its sub-tasks has
      unread comments, not only when the task itself does, so it shows with the sub-task list
      folded. Sub-task rows keep their own dots. It applies wherever the dot does (a project's
      focus view, the backlog, My board and the pinned dock); the tooltip and screen-reader label
      stay "Unread comments". Archived sub-tasks don't count
- [x] One timeline in the parent's sheet: the parent's **Comments** section lists its own
      comments and those of all its sub-tasks (archived sub-tasks excluded) in one oldest-first
      list, paged together with **Show older**. A sub-task's comment carries a small chip with
      the sub-task's current title just after the author's name; clicking it opens that
      sub-task's sheet. The header count ("Comments · 6") counts the whole timeline. Edit and
      delete follow the same rules as on the sub-task. The composer always posts to the parent.
      A sub-task's own sheet still lists only its own comments, never its parent's or siblings'
- [x] Moving between parents: the timeline follows the current structure, so a sub-task nested
      under a task (including by dragging, Phase 6.14) brings its comments into that task's timeline, and a sub-task
      promoted to a task takes its comments with it
- [x] Marking read: opening a parent's sheet marks the parent's comments and all its sub-tasks'
      comments read for you, clearing the parent's dot and every sub-task row's dot on that card,
      and marks read the mention notifications for those comments. Opening a sub-task's sheet
      still marks only that sub-task's comments read
- [x] Mention notifications on sub-task comments still open the sub-task's own sheet scrolled to
      the comment, as in Phase 6.17
- [x] Task references: typing `!!` in the composer (at the start of the text or after white space
      or an opening bracket) opens a picker of the tasks and sub-tasks in the same project, not
      archived, excluding the task being commented on; the shared backlog counts as one project
      and a My board task offers only that board's tasks. It filters by title as you type, shows
      a sub-task's parent title beside it, and is chosen with the arrow keys and Enter or a
      click, like the mention picker. The composer shows "!!Title"; the stored text holds a
      `!![task:<id>]` token, so a later rename shows the new title. The server rejects a token
      for a task outside the commented task's project
- [x] Reference chips: a reference reads as a chip with the task's current title that opens its
      sheet. An archived task's chip shows its title struck through and still opens it; a
      deleted task, or one moved to a project the reader can't see, reads "Unavailable task" and
      isn't a link. A reference only links: it sends no notification and adds nothing to the
      referenced task's comments or activity. In mention emails and notification details a
      reference reads as "!!Title"
- [x] Endpoints: `GET /api/tasks/:id/comments` on a task with sub-tasks returns the merged
      timeline, each comment carrying its `taskId`, plus the titles of its sub-tasks and of the
      tasks referenced on the page; `POST /api/tasks/:id/comments/read` on a parent marks its
      sub-tasks read too. A task DTO's `hasUnreadComments` becomes "this task or any of its
      sub-tasks"; `commentCount` stays the task's own. A `GET /api/tasks/:id/reference-candidates`
      (or a field on the existing mention-candidates response) feeds the `!!` picker
- [x] MCP: `list_task_comments` on a parent returns the merged timeline with each comment's
      `taskId`; `add_task_comment` accepts `!![task:<id>]` tokens in the body, limited to tasks in
      the same project
- [x] Tests: a sub-task's unread comment lights the parent's dot in every card view, including
      with the sub-task list folded, and an archived sub-task's doesn't; the parent's timeline
      merges and orders its own and its sub-tasks' comments, pages them together, chips the
      sub-task ones and opens the sub-task from the chip; a sub-task's sheet shows only its own;
      nesting and promoting move comments between timelines; opening the parent clears its and
      its sub-tasks' unread state and their mention notifications, while opening a sub-task
      clears only its own; the `!!` picker offers exactly the project's non-archived tasks (one
      backlog, one My board) without the current task; references store as tokens, render live
      titles, strike through archived tasks and show "Unavailable task" for deleted or hidden
      ones; references outside the project are rejected; references notify nobody; the MCP
      tools return `taskId` and accept reference tokens

**Decisions (2026-11-13).** Asked for by the user: a sub-task's unread comments put a dot on its
parent; the parent's sheet shows its sub-tasks' comments in one interleaved timeline with a chip
naming the sub-task, and the composer still posts to the parent; opening the parent marks its
sub-tasks' comments read too; `!!` references any task or sub-task in the same project and is
only a link, with no notification and no copy on the referenced task. Assumed on the user's
behalf, to correct if wrong: archived sub-tasks are left out of the parent's dot and timeline;
the sub-task's own sheet doesn't show its parent's comments; the header count covers the whole
timeline while the DTO's `commentCount` stays per task; mention notifications on sub-task
comments still open the sub-task; the `!!` picker leaves out archived tasks and the current task;
references to deleted or no-longer-visible tasks read "Unavailable task". This plan has no §14
Decisions section, so the entry is recorded here.

**Implementation notes (2026-11-13).** Built by two parallel agents on a contract landed first in
`packages/shared/src/comments.ts`: references store as `!![task:<id>]` tokens (`referenceToken`,
`REFERENCE_TOKEN_PATTERN`, `parseReferenceIds`), `commentSegments` gained a `reference` segment and
`commentLength` counts a reference as one character, `commentPlainText(body, nameOf, titleOf?)`
renders "!!Title" / "!!Unavailable task" for emails, notification excerpts and MCP, and the DTOs
carry `references`, `threadTasks`, `threadCommentCount` and read `summaries`.
- *Server* (`commentService.ts`, `commentSummary.ts`): a "thread" is the task plus its non-archived
  sub-tasks (read from the live structure, so nesting and promoting move comments between timelines
  with no data change); pages, counts and read markers run over it, and a sub-task's own page stays
  its own. `loadCommentSummaries` rolls a non-archived child's unread into its parent (one query,
  `parent_id = ANY(ids)` as well as `task_id = ANY(ids)`, so the Pinned list — which never asks for
  children — still dots). A write refuses `!!` tokens outside the commented task's project (archived
  targets and self-references pass; only the picker leaves them out), and reads resolve each token
  per reader through `projectRoleFor`, once per project. `referenceCandidates` is one same-project
  rule: the backlog and each personal board are single projects, so their scopes follow for free.
  Sub-tasks have no API to archive, so the dot/timeline tests archive one by `UPDATE`.
- *Client*: the dot work needed no card changes — the parent's dot reads the server's rolled-up
  `hasUnreadComments`. `lib/references.ts` mirrors `lib/mentions.ts`; the picker fires on `!!` at
  the start or after white space or an opening bracket (never on one `!`), a `!` inside the query
  ends it, and picking inserts "!!Title " with `toStoredRefs` swapping titles for tokens
  longest-first by literal scan. Editing an unavailable reference keeps its raw token through the
  round-trip (its title can't be re-chosen). Writes land in the *sheet's* page cache (`pageTaskId`)
  with `threadCommentCount`, so edits of a rolled-up comment from the parent's page update the right
  pages; the read `summaries` patch every card dot to the server's recomputed value. Chips:
  source chips `data-comment-source`, reference chips `data-reference`, sky tint, struck when
  archived, and plain "!!Unavailable task" when not available; when a chip's task is not in the
  loaded lists it renders as plain text (a title the app doesn't have would be stale).
- *Tests*: shared 129 (`comments.test.ts`), backend 492 (`comments.test.ts` now 32 tests, the two
  6.17 assertions 6.18 replaces flipped), frontend 421 (`references.test.ts` new, seven cases added
  to `TaskComments.test.tsx`). No browser check was done; the `!!` picker and chips in a real
  browser join Phase 7's E2E suite.

**Deliverable**: A parent task's card and sheet surface the whole conversation on it and its
sub-tasks, so a sub-task comment is never missed behind a folded list, and comments can link to
other tasks in the project with `!!` the way they mention people with `@`.

---

### Phase 6.19: Working weekends (short, between Phases 6.18 and 7)

Events such as a party fall on a Saturday, but the calendar treated weekends as days off: a phase
on a Saturday after a Friday phase counted as breaking their link, and moves skipped weekends. A
workspace setting now decides whether weekends are working days. With it on, nothing about
scheduling skips weekends; with it off, phases and projects keep to weekdays.

- [x] Setting: Settings > **General** has a **Working weekends** switch for the whole workspace,
      off by default. Everyone sees it; only system admins change it (`GET`/`PATCH
      /api/workspace/settings`, one `workspace_settings` row)
- [x] On: every day is a working day (`workspaceCalendar(true)`): durations, phase and project
      moves, auto-shift, the Schedule dialog's Compact and Expand, reminders carried along and
      default phase dates count every day, and any day can be a start or an end
- [x] Off: Monday to Friday, as before. A phase or project can't start or end on a weekend: the
      Schedule calendar greys weekend days out and can't pin them (arrow keys step over them),
      dragging a project on the roadmap snaps it to weekdays in the direction of the drag
      keeping its length in working days, a new project's default dates are on weekdays, and the
      API refuses a new or changed weekend start or end ("can't start or end on a weekend").
      Dates already on a weekend stay until they are changed
- [x] Finish → start links are met by any start after the predecessor's last day, weekends
      included (§2.3), so linking phases that are already in order never moves them
- [x] Tests: the calendar helpers (`toWorkingRange`, `moveRange`, reminders), the setting's
      access and default, weekend dates refused without it and allowed with it, and shifts that
      count every day with it (`workspaceSettings.test.ts`)

**Deliverable**: A workspace can schedule weekend work and events, or keep every phase and
project on weekdays, with one switch.

---

### Phase 6.20: Live updates for every viewer (short, between Phases 6.19 and 7)

A change visible to several people — in the app, or made through MCP by a personal API key — only
reached other viewers on refresh or window focus. Views now update themselves: every committed
change announces *what kind* of data it touched on a Postgres channel, the SSE stream carries
that to every open connection, and each viewer refetches just the queries that kind can move.
The announcement never carries data, and the actor's own connections are skipped: their tab has
already refetched what it wrote (other tabs of the same account share that skip; the next focus
or reconnect catches them up).

- [x] Announce: `announceChange(db, kind, actorUserId)` (`services/changeStream.ts`) notifies on a
       second channel (`powerscape_changes`, payload `[kind, actor]`) from inside the writing
       transaction, so Postgres delivers it only if that transaction commits — a rollback or a
       schedule dry-run announces nothing
- [x] Coverage: `writeAudit` announces every audited change, which is every REST and MCP entity
       write (tasks, phases, projects, dependencies, subscribers, members, task tags, attachments,
       undos and approved MCP writes alike); comments, tag CRUD, team changes (a user's role or
       status, invitations) and the workspace settings — un-audited paths — announce at their own
       service or route
- [x] Stream: the existing `/api/notifications/stream` connection now also carries `event: changed`
       with `{kinds: [...]}`; the hub merges announcements for 100ms, so one undo batch of dozens
       of audit rows is one event, and every replica listening to the channel serves the
       connections it holds (Phase 6.5's multi-instance rule unchanged)
- [x] Client: `applyChangeKinds` (`queries/useLiveSync.ts`) maps each kind to the query families
       the local mutations' `onSettled` handlers invalidate — boards, backlog, My board, Pinned,
       the roadmap, search and the team overview for any entity change, plus comments, tags,
       member/subscriber pickers, the user lists, and the activity feeds with every event. An
       unrecognised kind (a newer server) and a reconnect both refetch everything live (`catchUpLive`)
- [x] Long member names and emails no longer break Settings > People: each row's name and email
       truncate with a hover title and the action cluster stays on one line (invitations and the
       account card's email too)
- [x] Tests: hub delivery rules with fake connections (`notificationHub.test.ts`); a real-Postgres
       stream test that a committed change reaches every viewer but the actor
       (`notifications.test.ts`); the kind → queries mapping, merging and fallback (`useLiveSync.test.ts`)

**Deliverable**: Two people (or an MCP client and a person) working in the same workspace see each
other's changes without refreshing, on one stream that costs nothing when nothing changed.

---

### Phase 6.21: The newest comment on the expanded card (short, between Phases 6.20 and 7)

A thread of comments lived only in the task sheet, so a conversation could be running behind a
card nobody had opened. On an expanded card in the phase view — in every card view, since they
share the card — the newest active comment now shows directly under the markdown preview, and
clicking it jumps to that very comment in the task's sheet.

- [x] Data: each task DTO carries `latestComment` — the newest non-deleted comment of the task's
       thread (its own plus, for a parent, its non-archived sub-tasks', matching the sheet's merged
       thread and the unread dot) — as `{id, authorName, text, createdAt}`, where `text` is the
       excerpt `commentExcerpt` cuts (its first few non-blank lines, mentions read `@Name` and
       references `!!Title`). Null when the thread has no active comment; a deleted or archived
       newest comment falls back to the one before
- [x] Loading: `loadCommentSummaries` fetches it with the counts it already computes — one newest-
       comment query per task list plus two small lookups only when the shown lines hold mentions
       or references — so no per-card comment request is ever made. The sheet's page cache stays
       the source of the full thread
- [x] Card: a line directly under the description block when the card is expanded (the board-wide
       *Expand tasks*, the card's own chevron, or the description's click) — same inset as the
       description's own box and even breathing on every side, so it reads as part of the card: a
       small bubble icon, the author, the text on up to three clamped lines (hover for the excerpt
       whole) and the time. Clicking opens the task's sheet *at that comment* through the existing
       `?comment=` deep link (`openTask` takes the comment id), which loads older pages until the
       comment is in, scrolls to it and highlights it. On the card itself the highlight is a hover
       state only — the sheet's amber ring and wash appear while the pointer is over the row, and
       no standing selection marks it. Sub-task rows keep their one line as they are
- [x] Freshness: comment posts, edits and deletes from this tab refetch the card lists (the sheet's
       own pages stay patched in place), and the Phase 6.20 `comment` announcement does the same
       for every other viewer, so the line keeps up with the conversation live
- [x] Tests: the DTO line — newest of the merged thread, sub-task roll-up, fallback after delete
       or archive, mentions and references read, landing on the canvas's task rows
       (`comments.test.ts`); the card itself in all three views — hidden while collapsed, opens the
       sheet, nothing without an active comment, not on sub-task rows (`TaskCardComment.test.tsx`)

**Deliverable**: Expanding a card shows what the conversation about it last said, and one click
goes straight to that comment in the sheet.

### Phase 6.22: Version label, rich text spacing, five-line expanded descriptions and a collapsing search box (short, between Phases 6.21 and 7)

Small refinements to the shell, rich text and task cards: the sidebar shows which version of the
app is running, rendered descriptions and comments get more room between lines, expanded cards
show a five-line description, and the titlebar's search box folds into an icon on narrow windows.

- [x] App version: one constant, `APP_VERSION` in `packages/shared`, is the only place the version
      is set; changing it there changes it everywhere it is shown. Set it to `0.9.0.0`. It is a
      four-part display version, not semver, so the workspaces' `package.json` versions are left
      as they are and nothing parses it
- [x] Version in the sidebar: the expanded sidebar shows `v0.9.0.0` in small muted text
      (`text-xs text-zinc-500`) directly below the Pinned group, inside the sidebar and outside the
      group's border and glow, so it sits at the very bottom whatever the group's height. The
      collapsed rail shows no label; the version is the `title` of the rail's bottom edge instead
- [x] Rich text line spacing: rendered descriptions and comments (`RichText.tsx`, wherever it is
      used: the task sheet, the expanded card, comment threads) leave more space after each line,
      a gap of about a third of a line below every line break, so separate lines read as separate
      paragraphs. The task sheet's description box shows the same spacing when not being edited;
      the editing textarea keeps plain line spacing, as a textarea can't space typed lines apart
      from wrapped ones (and it shows the raw markers anyway). Comments get the same gaps
      (`CommentText` in `TaskComments.tsx`). Fenced code blocks and checklist rows keep their
      current tight spacing, and a wrapped line keeps its normal line height (the gap is between
      lines the user typed, not inside one)
- [x] Five-line description on the expanded card: when a card is expanded (`TaskRow.tsx`, in a
      project's focus view and wherever else the same card is shown: My board and the backlog), its
      description shows at most five lines and ends in an ellipsis when there is more, instead of
      the whole text; the full description is read in the task sheet. Clicking the description
      opens the task sheet, the same target as the card's title (links and images in it keep their
      own clicks, and selecting text opens nothing), at the description: as the card's comment line
      does for its comment (`?comment=`), it opens with `?section=description` (project task URL,
      My board and the backlog), and the sheet scrolls the description into view and lights it in
      the same amber for the same 2.5 s. A click on the description or the comment line while the
      sheet is already open there jumps and lights it again, though the URL doesn't change (a
      `sheetJump` counter in the UI store, bumped by each such click, keys both highlights, and a
      repeat restarts the fade). Opening the task any other way clears it; expanding and
      collapsing is the card's expand button and the board's Expand control only. The collapsed
      card keeps its four-line preview.
      The five lines count the line gap above, so the clamp never cuts a line in half
- Even expanded cards *(built, then dropped at the user's request on 2026-11-16)*: expanded
  cards reserved the five-line description height and the newest-comment row so they shared one
  size. Removed again; expanded cards size to their content as before Phase 6.22, and the card's
  expand button and open state are unchanged from Phase 6.21
- [x] Description surface: the task sheet's rendered description (the description box while not
      being edited, `.rich-preview`) is white in the light theme and a step lighter than the
      fields around it in the dark theme (white under the dark theme's light text would be
      unreadable); the editing textarea keeps the field colour. Added at the user's request while
      building (a lighter panel behind the card's own description was tried and removed again)
- [x] Collapsing search box: when the window is too narrow for the titlebar to hold the full
      search box beside the breadcrumb (below about 900px wide), the box collapses into a
      magnifier icon button in the same place, labelled "Search". A click on the icon or a search
      hotkey (`/` or Ctrl+F) expands the box over the titlebar with focus in it; Escape, or a click
      outside while the query is empty, collapses it again. A non-empty query or open results keep
      it expanded. Above the width the box is always shown as now. The results panel and filter
      chips behave the same in both states. Esc in the search box now closes only the search, never
      the project focus view behind it (the box is `data-esc-local`); before, Esc there also closed
      the focus view. The fold waits for the key or click to finish, and the magnifier stays mounted
      (hidden) while the box is open, so the focus view never reads them as outside its panel
- [x] Tests: `APP_VERSION` is `0.9.0.0` and the sidebar renders it below the Pinned group, not in
      the collapsed rail; rendered rich text puts the line gap between typed lines but not inside
      code blocks or checklists; an expanded card clamps a long description to five lines with an
      ellipsis and keeps the four-line clamp when collapsed; clicking the description opens the
      sheet like the title, at the description, without expanding the card, and a link in it keeps
      its click; the sheet lights and scrolls to the description only when opened at it
      (`SheetDescriptionHighlight.test.tsx`), and a repeat click with the sheet already there
      lights the description or the comment again (that file and `TaskComments.test.tsx`); below the
      breakpoint the search box renders as an icon button that the click and the hotkeys expand
      and focus, Escape collapses, and a non-empty query keeps open; above it the full box shows
      (`version.test.ts`, `AppVersion.test.tsx`, `RichText.test.tsx`, `TaskComments.test.tsx`,
      `ExpandedCardDescription.test.tsx`, `SearchHud.test.tsx`)

**Decisions (2026-11-16).** Taken on the user's behalf, to correct if wrong: the version lives in
`packages/shared` so the frontend and backend can both read it, and stays apart from the
`package.json` versions because npm needs three-part semver; the label is hidden on the collapsed
rail; the line gap is about a third of a line; the search box
collapses below about 900px and expands over the titlebar rather than pushing the breadcrumb
aside; the expanded card's five-line clamp and even size apply in every view that shows the
card (focus view, My board, backlog) and the collapsed card keeps four lines. Made while building
(2026-11-16): the editing textarea keeps plain spacing; Esc in the search box no longer closes the
project focus view; the even card size was dropped after it was built; at the user's request
the description now opens the task sheet like the title instead of expanding the card, and
highlights the description there the way the comment line highlights its comment; both now jump
and light again when clicked with the sheet already open at that part. This plan
has no §14 Decisions section, so the entry is recorded here.

**Deliverable**: The sidebar shows the running version from one project-wide constant, rich text
lines are easier to tell apart, expanded cards show five description lines, and
the search box stays usable as an icon on narrow windows.

### Phase 6.23: OAuth sign-in for the mail server (short, between Phases 6.22 and 7)

Phase 6.10 signs in to the SMTP server with a user name and password only. Microsoft 365 and
Google Workspace are retiring password sign-in for SMTP, so this phase lets the mail service sign
in with OAuth 2.0 (SMTP XOAUTH2) instead. Everything else about mail stays as it is: it is still
optional, set by environment variables, and sent through the same mail service.

- [x] Mail sign-in method: a new `SMTP_AUTH` variable picks how the app signs in to `SMTP_HOST`:
      `password` (the default, today's `SMTP_USER` + `SMTP_PASSWORD`, or no sign-in when both are
      unset) or `oauth2`. Nothing changes for an existing deployment that leaves it unset
- [x] OAuth settings: with `SMTP_AUTH=oauth2` the app reads `SMTP_USER` (the mailbox it sends as),
      `SMTP_OAUTH_CLIENT_ID`, `SMTP_OAUTH_CLIENT_SECRET`, `SMTP_OAUTH_TOKEN_URL` and
      `SMTP_OAUTH_SCOPE`, plus an optional `SMTP_OAUTH_REFRESH_TOKEN`. `SMTP_PASSWORD` must be unset
      in this mode. All are added to `config.ts`, `.env.example`, `docker-compose.yml` and
      `docker-compose.prod.yml`. A missing or contradictory setting stops the app at startup with a
      message naming the variable, as a half-set mail configuration does now
- [x] Two grants, picked by whether a refresh token is set: without one, the client-credentials
      grant (app-only sign-in, the Microsoft 365 / Exchange Online route: an Entra app registration
      with the `SMTP.SendAsApp` permission and the mailbox granted to its service principal); with
      one, the refresh-token grant (the Google Workspace / Gmail route, and delegated Microsoft
      365). The README gives the token URL, scope and setup steps for both providers
- [x] Access tokens: fetched from the token URL on the first send, cached in memory and renewed a
      minute before they expire, or at once when the server rejects one; a refresh token the
      provider rotates is used for the rest of the process's life. Tokens, the client secret and
      the refresh token are never logged or sent to the browser (`MailOAuthTokens` in
      `backend/src/services/mailOAuth.ts`; the XOAUTH2 transport in `mailService.ts`)
- [x] Failures: a token request that fails is reported like any failed send: the invitation or
      reset is kept, `emailError` names the cause ("Could not get a mail sign-in token: …" without
      secrets), and the admin still gets the link to copy. Startup does not contact the provider,
      so a provider outage never stops the app
- [x] Check the mail setup: a "Send test email" action in Settings (system admin only,
      `POST /api/mail/test`, shown only while mail is on) sends a short message to the admin's own
      address and shows whether it went out or the error, so a new sign-in setup can be checked
      without inviting anyone (the Email section in `SettingsPage.tsx`, between General and
      Notifications)
- [x] Tests: config parsing for each `SMTP_AUTH` mode, including the startup errors for missing
      OAuth variables and for a password set in OAuth mode; the client-credentials and
      refresh-token grants request the right fields; a cached token is reused until a minute
      before expiry and renewed after a rejection; a token failure keeps the invitation and returns
      `emailError` without the secret; the test-email endpoint is admin-only, refused while mail is
      off, and reports success and failure; password mode behaves exactly as before
      (`mail.test.ts`, `mailOAuth.test.ts`, `MailSection.test.tsx`)

**Decisions (2026-11-16).** Taken on the user's behalf, to correct if wrong: OAuth is generic
SMTP XOAUTH2 configured by environment variables like the rest of mail, not a sign-in flow in the
Settings UI; the client-credentials grant is the default (no refresh token to keep alive) and
targets Microsoft 365, with the refresh-token grant for Google; sending through a provider's HTTP
API (such as Microsoft Graph `sendMail`) is left out, since both providers accept XOAUTH2 over
SMTP and it keeps one transport; the Entra app registration may be the same one Phase 8 uses for
SSO, but neither phase depends on the other; a "Send test email" action is added so the setup can
be checked. Made while building (2026-11-16): OAuth variables set without `SMTP_AUTH=oauth2` are
refused at startup rather than silently ignored; the refresh-token grant also sends the scope
(Microsoft's v2 endpoint requires it, Google accepts it); concurrent sends share one grant
request; a token answer without `expires_in` is treated as one hour; a rejected sign-in is
nodemailer's `EAUTH` or SMTP 535, and is retried exactly once with a fresh token; the test-email
endpoint answers 200 with `sent: false` and the error on a failed send (a failure is reported, not
thrown) and 400 while mail is off. This plan has no §14 Decisions section, so the entry is
recorded here.

**Deliverable**: A workspace on Microsoft 365 or Google Workspace can send invitations, password
resets and notification emails while signing in to the mail server with OAuth instead of a
password, and an admin can check the setup with a test email.

### Phase 6.24: Email changes, admin-only Settings and notification preferences (short, between Phases 6.23 and 7)

Lets users change their own email address, proving they can read the new one first, lets the
admin's mail test go to a chosen address, makes Settings an admin page whose Notifications section
becomes the workspace template, and gives every user their own copy of it on the Profile page,
with browser notifications as a third channel.

- [x] Change email: the Profile page has an Email section showing the current address and a
      "Change email" form that takes the new address and the current password (an account without
      a password, such as a future SSO-only one, is not asked for it). Submitting does not change
      the address: it emails a confirmation link to the new address, and the account keeps the old
      address until the link is used
- [x] Verification: the link carries a single-use token (stored hashed, expiring after 24 hours,
      built from `PUBLIC_URL` like the other emailed links). Opening it signed in as the same user
      swaps the address and shows a confirmation; an expired, used or wrong-user link says so and
      changes nothing. The old address gets a short notice that the address was changed. Starting
      a new change invalidates the earlier pending one, and the Profile page shows the pending
      address with Resend and Cancel
- [x] Rules: the new address must be valid and not already used by another user or pending
      invitation (case-insensitive, checked on request and again on confirmation, with a message
      that does not reveal other accounts' details beyond "already in use"), and a change to the
      current address is refused. Requests are rate limited. Changing the address ends the user's
      other sessions, writes an activity entry, and updates the address everywhere the user is
      shown
- [x] No mail configured: the form is disabled with the same "mail is not configured" note used
      for password resets, since the address cannot be verified; a system admin can still correct
      a user's address from Settings > Users
- [x] Test email target: the system admin's mail test in Settings (`POST /api/mail/test`) takes an
      optional recipient address field, defaulting to the current user's own address. It sends the
      same short test email to that address and reports whether it went out, so delivery to other
      domains and mailboxes can be checked; the address is validated, nothing is stored, and the
      endpoint is still admin only and refused while mail is off
- [x] Admin-only Settings: the Settings page, its sidebar link and its go-to key are shown only to
      system admins (the `CHORD` entry is ignored for members and left out of the help dialog and
      go-mode hint for them). Members who open `/settings` directly are redirected to the roadmap,
      and the settings endpoints refuse non-admins on the server too. Everything a member still
      needs moves to the Profile page (their notification preferences below, plus the email
      change above); anything else on Settings that members use today (for example tags) is
      checked and kept reachable for them
- [x] Notification template: Settings > Notifications becomes the workspace default for new users.
      It holds the same per-type In-app and Email switches and lead times as before, and
      editing it changes only what users created afterwards start with and users who have not
      overridden a setting (see below); it never rewrites a user's own overrides
- [x] Profile notification preferences: the Profile page gets a Notifications section that is a copy
      of the template's controls. Each setting shows the template value until the user changes it;
      a changed setting is stored as an override and marked, with a "Reset to default" per setting
      and for the whole section. Delivery uses the user's override, falling back to the template,
      so each user's Email column is their own override of the template
- [x] Global email switch: the per-user master email switch (Profile page, `users.email_notifications`,
      `MeDTO.emailNotifications`, `PATCH /api/auth/me`) is removed and becomes a workspace setting,
      `emailNotifications` (default on) in `workspace_settings`, set from a switch in Settings >
      Email with text saying that when off no notification emails are sent to anyone until it is
      switched back on. Only admins change it (`PATCH /api/workspace/settings`); every user reads
      it from `GET /api/workspace/settings`. Off, `notify` sends no notification email for any
      type, the reminder job included, while in-app and browser notifications are unaffected;
      password resets, invitations, email-change mail and the admin mail test still send. Nothing
      turns it back on automatically (not a user's reset, not a restart). The Profile page's
      Notifications section greys its Email column when it is off, with the note "Email
      notifications are turned off for this workspace"
- [x] One shared component: the template and the Profile section render from a single notification
      preferences component and a single backend resolver (template value, then user override),
      each parameterised by what it edits (template or user), so the switch list, lead-time
      inputs, labels and the resolution logic exist once and a new notification type is added in
      one place
- [x] Browser notifications: no separate switch. A type's In-app switch drives both the header
      tray and the browser: when an in-app notification is created for a user (its In-app switch
      is on), the open app also shows a system notification (Notification API) with the same
      title and text when browser permission is granted, and clicking it focuses the tab and opens
      the item. Permission is requested from a button on the Profile page, never on load; when it
      is denied or unsupported a note beside that button says so (tray only), and nothing fires
      without permission. The Profile page also has a "Send test browser notification" button
      next to the permission control: it asks for permission first if it is undecided, then shows
      a local "Powerscape" test notification straight through the Notification API (no server),
      with feedback text when blocked or unsupported. Each notification fires once per browser
      even with several tabs open, and it uses the live-update channel, so it only fires while
      the app is open (no push service)
- [x] Tests: requesting a change sends mail to the new address and leaves the old one in place;
      the token swaps the address once and only for its own user; expired, reused, cancelled and
      superseded tokens are rejected; duplicate addresses (any case) are refused on request and
      on confirmation; wrong password is refused; other sessions end after the swap; the old
      address is notified; the form is disabled when mail is off; the mail test defaults to the
      user's own address, honours a custom target, rejects an invalid one, and stays admin only; Settings is hidden from members in the sidebar, go-to and by direct URL and
its endpoints refuse them; new users start with the template values; a user's override beats the
template, resetting restores it, and editing the template leaves overrides alone; the template and
Profile sections share one component and one resolver; browser notifications fire once per
notification when permitted, never when denied or unsupported, and the Profile test button
requests permission first when undecided, shows a local notification and reports a block; with
the global email switch off no notification email is sent while in-app still delivers and other
mail still sends, the switch persists and is admin only, Profile no longer shows it, Settings
shows it to admins, and the preferences component greys its Email column

**Deliverable**: Users can change their email address after confirming they own the new one,
manage their own notification preferences (in-app, which also shows as a browser notification, and email) on the Profile page over a
workspace template that only admins edit in Settings, and admins can send the mail test to any
address.

### Phase 6.25: Automated backups and page titles (short, between Phases 6.24 and 7)

The app takes its own backups on a schedule: a zipped database dump and a separately zipped copy
of the attachments, written to a backup volume and pruned to the newest N runs. Admins can see the
backups and start one from Settings. Restoring stays a manual `pg_restore` and unzip. The
browser tab's title also shows where the user is in the app.

- [x] Configuration: backups are set in the environment and passed through both Compose files:
      `BACKUPS_ENABLED` (default `false`, so existing deployments change nothing until they opt
      in), `BACKUP_KEEP_N_VERSIONS` (default 7, at least 1), `BACKUP_SCHEDULE` (a five-field cron
      expression, default `0 2 * * *`, in the container's time zone, which is UTC unless `TZ` is
      set) and `BACKUP_DIR` (default `/app/backups`). An invalid count or schedule stops the app at
      startup with a message saying why, the same way a half-set mail configuration does. With
      backups off, the other three values are not checked
- [x] Backup volume: `docker-compose.yml` mounts a named `app-backups` volume at `/app/backups`,
      owned by the non-root app user, and `docker-compose.prod.yml` keeps it. The production image
      adds the Postgres client (`pg_dump`) at the same major version as the Compose Postgres
      (18), so a dump never comes from an older client than the server
- [x] Backup run: each run takes one UTC timestamp and writes two files to `BACKUP_DIR`:
      `powerscape-db-<timestamp>.zip`, which holds a custom-format `pg_dump` of `DATABASE_URL`
      (`powerscape.dump`, restorable with `pg_restore`), and `powerscape-attachments-<timestamp>.zip`,
      which holds the uploaded attachment files from `STORAGE_DIR` with their paths kept. An empty
      attachments folder still produces an empty archive, so every run is a pair. Files are written
      under a temporary name and renamed when complete, so a crashed or failed run never leaves a
      file that looks like a finished backup. A failed run deletes its partial files and keeps
      every earlier backup
- [x] Scheduling: the job runs inside the app server. With several replicas, one instance runs
      each scheduled backup (a Postgres advisory lock, like the reminder job), and a run that starts
      while another is still going is skipped and logged, not queued. The replicas must share
      the backup volume, as they already share the attachments volume
- [x] Retention: after a successful run, the newest `BACKUP_KEEP_N_VERSIONS` runs are kept and older
      pairs are deleted together (the database zip and the attachments zip with the same
      timestamp). Pruning only touches files that match the backup naming pattern, so other files
      in the volume are left alone. A failed run prunes nothing
- [x] Backups in Settings: the admin-only Settings page gets a Backups section showing whether
      backups are enabled, the schedule, the number kept, the next scheduled run, the last run's
      result (time, duration and, on failure, the error), and the kept backups newest first with
      the size of each file. A "Back up now" button starts a run (refused while one is running,
      and also available while scheduled backups are off, as long as the backup volume is
      writable). The new run counts toward retention. The section only reads the backup volume:
      it does not offer restoring, downloading or deleting backups. The endpoints refuse
      members. Default: a failed run is shown in the section and the server log, and sends no
      email or notification
- [x] Restore documentation: the README explains how to restore from a pair (unzip, `pg_restore
      --clean --if-exists` into the database, unzip the attachments into the `app-images` volume),
      and the Phase 7 backup/restore drill uses these files
- [x] Page titles: the browser tab title shows the user's location, most specific first, joined
      by ` < ` and ending in ` – Powerscape` (an en dash). A page alone is `Roadmap – Powerscape`,
      `My board – Powerscape`, `Shared Backlog – Powerscape`, `Team – Powerscape`, `Archived –
      Powerscape`, `Settings – Powerscape` or `Profile – Powerscape`, using the sidebar's labels.
      A project's focus view is `Project Y < Roadmap – Powerscape`. An open task sheet puts the
      task first and names the view it was opened from: `Task X < Project Y – Powerscape` in a
      project, `Task Z < My board – Powerscape` on My board and `Task Z < Shared Backlog –
      Powerscape` on the backlog. A sub-task's sheet is `Sub-task < Task X < Project Y –
      Powerscape`. The sign-in, forgot-password, reset, invitation and email-confirmation pages
      have their own titles (`Sign in – Powerscape` and so on). The title follows renames
      (including live updates from other viewers) and changes as soon as a sheet opens or closes.
      Until the project or task has loaded, or when it is not found or not visible to the user,
      the title shows only the part above it, so no ID or stale name appears. Names are shown in
      full, and the browser shortens them. `index.html` keeps `Powerscape` as the title before the
      app loads. One hook sets the title from the current route and open sheet, so a new page gets
      its title in one place
- [x] Tests: the config is parsed with its defaults, and an invalid count or cron expression
      stops startup, but only while backups are on; a run writes a database zip whose dump
      `pg_restore --list` accepts and an attachments zip holding every stored file, both with the
      same timestamp; an empty attachments folder still makes an archive; a failing `pg_dump`
      leaves no partial file and deletes no earlier backup; retention keeps the newest N pairs,
      deletes older pairs together and ignores unrelated files; two instances starting together
      run one backup; a run is skipped while another is in progress; the Settings section lists
      backups and the last result, "Back up now" works and is refused during a run, and members
      are refused by the endpoints and never see the section; with backups off no scheduled run
      happens; each sidebar page and auth page sets its title; a project's focus view and a task
      sheet opened from a project, My board and the backlog give the expected chain, as does a
      sub-task's sheet; renaming the task or project updates the title; closing a sheet restores
      the view's title; a loading, missing or inaccessible task or project shows no ID or stale
      name

**Decisions (2026-11-18).** Agreed with the user: backups run daily at 02:00 by default, set by a
`BACKUP_SCHEDULE` cron variable. The job runs inside the app, not in a separate Compose service.
Admins get status and a "Back up now" button in Settings, but no in-app restore. A run's two zips
share one timestamp, and `BACKUP_KEEP_N_VERSIONS` counts runs, not files. Chosen on the user's
behalf: backups are off by default, the backup folder is `/app/backups` on an `app-backups`
volume, and failures are reported only in Settings and the log. Page titles: asked for by the
user in the form `Task X < Project Y – Powerscape`. Chosen on the user's behalf: pages use the
sidebar's labels (so `My board`, not `My Board`), a task's title names the view it was opened from
rather than always its project, a sub-task adds its parent task, and names are never truncated by
the app. This plan has no §14 Decisions section, so the entry is recorded here.

**Deliverable**: Setting `BACKUPS_ENABLED=true` in Compose gives a daily zipped database dump and
a separately zipped attachments archive on a backup volume, kept to the newest
`BACKUP_KEEP_N_VERSIONS` runs, and admins can see the backups and start one from Settings. The
browser tab's title names the open task, project or page, such as `Task X < Project Y – Powerscape`.

### Phase 6.26: Project tags, roadmap members and workspace roles (short, between Phases 6.25 and 7)

Projects get their own tags, separate from task tags, and take their colour from their primary
tag. The roadmap gains a filter bar of project tag and member chips, built from the Kanban filter
components, whose chips filter the roadmap and can be dragged onto a project to tag it or add a
member. A new Workspace Admin role can read and modify every project, and the existing admin role
becomes Global Admin.

- [x] Project tags: a tag list of their own (`project_tags`: name unique regardless of case,
      colour, creator), separate from task tags, so a project tag never appears on a task, in the
      Kanban filters or in a task's Tags picker, and a task tag never appears on a project. The
      same name may exist in both lists. A project carries any number of project tags
      (`project_tag_links`: project, tag, when added). Anyone can add a project tag; changing or
      deleting one is for its creator or an admin, as for task tags. Deleting a tag removes it
      from every project
- [x] Managing project tags: the Profile page's tag list gains a "Project tags" section next to
      the existing one (renamed "Task tags"), using the same `TagsSection` rows, `TagChip` and
      swatch picker
- [x] Primary tag: a project's first tag becomes its primary tag, stored as
      `projects.primary_tag_id`. The project's tag picker can mark another of its tags as
      primary; the primary tag is marked with the same crown icon the members list uses for
      "Make owner". Removing or deleting the primary tag promotes the project's earliest-added
      remaining tag; a project with no tags has no primary tag
- [x] Colour from the primary tag: a project is drawn in its primary tag's colour wherever its
      colour shows today (the roadmap bar and its phase sub-bars, the label's colour dot, the
      dependency chains, the focus view's zoom, header band and tinted surface, and the done
      confetti). Recolouring a tag recolours its projects live for every viewer. A project with
      no primary tag is drawn in a neutral grey with a dotted outline on its bar and label dot,
      and its focus view uses the neutral grey header
- [x] The per-project colour goes: the colour picker leaves the create-project dialog and the
      project details, and a new migration drops `projects.color_tag`. Existing projects become
      neutral until tagged (chosen on the user's behalf; no colour is carried over into a tag)
- [x] Roadmap filter bar: a bar to the right of the zoom pill in the roadmap's header band, made
      from the `KanbanFilters` chip sections (overflow button, selected backdrop, add buttons from
      `FilterAdders`), with a "Project tags" section and a "Members" section. It has no
      Completion toggle. It stays in the header band (`border-b border-zinc-800`) and stays
      visible while the roadmap scrolls. The Kanban views' filter bars are unchanged
- [x] Filtering the roadmap: selected chips hide projects that don't match, with the same
      matching as the Kanban filters (any selected tag within Project tags; any selected member,
      owner included, within Members; both sections must match when both are set). Dependency
      arrows to hidden projects are hidden; filtering never changes dates or the auto-shift
      engine. "Expand all" and keyboard navigation act on the shown projects only. Selections
      persist for the session, like the Kanban filters
- [x] Dragging a project tag onto a project: dropping a Project tags chip on a project's label or
      bar adds the tag (becoming primary if the project had none); dropping a tag it already has
      does nothing. Needs the project `admin` role (as do all changes to a project's tags: the API,
      the focus view picker and the roadmap); for anyone else the drop target never highlights.
      Dragging a chip never starts a project move, and move lock has no effect on it
- [x] Dragging a member onto a project: dropping a Members chip on a project's label or bar adds
      that user as a project member with the `editor` role; dropping a current member, or the
      owner, does nothing and keeps their role. Needs project `admin`; the owner is unchanged
- [x] Roadmap label: an expanded project's label shows its tags on a line under the members
      (primary first with a crown, two shown, the rest behind a "+n" button that lists every tag;
      "No tags" when empty). Project admins get an x on each tag chip and on each member chip
      (not the owner) to remove it. With
      remove buttons a label shows two member chips, not six, so nothing is cut off; the rest sit
      behind a "+n" button, like the filters' overflow, that opens a list of every member with the
      same remove buttons. The expanded summary is three lines tall
- [x] Removing a member who owns tasks: from the roadmap label or the focus view's Members card,
      removing a member who owns tasks in the project (sub-tasks included) opens a prompt. Roadmap
      tasks always have an owner, so there is no unassigned state: the choice is to reassign their
      tasks to another member of the project (a picker, the project owner by default) or to leave
      them assigned to the member being removed. Reassigning goes through the normal task update,
      so each new owner is notified and the change is logged. A member with no tasks is removed
      without a prompt. `DELETE /api/projects/:id/members/:userId?reassignTo=<userId>` does it in
      one transaction; the target must be another member or the owner, and without `reassignTo`
      tasks stay as they are
- [x] Keyboard fallback in the focus view: the project's details gain a Project tags picker (add,
      remove, mark primary), and the existing members section stays the way to add, remove or
      change the role of a member, so nothing needs a drag
- [x] API, live updates and history: `GET/POST/PATCH/DELETE /api/project-tags`,
      `PUT /api/projects/:id/tags` (`{tagIds, primaryTagId}`); the project list and project DTOs
      carry `tagIds` and `primaryTagId` and drop `colorTag`. Tag and member changes reach other
      viewers through live updates and are written to the project's activity log. The MCP
      project tools return a project's tags and can set them, and no longer take a colour
- [x] Workspace Admin role: a third system role, `workspace_admin`, between Global Admin and
      Member (a new migration widens the `system_role` CHECK on `users` and `invitations`). A
      Workspace Admin can read and modify every project as if they were its project `admin`
      (edit, phases, tasks, members, subscribers, project dependencies, archive and delete),
      without being added to `project_members`; their `myRole` on every project is `admin`.
      Everywhere a Global Admin sees all projects (the roadmap, the Archived page, Team Overview,
      search, the MCP tools), a Workspace Admin does too. They can also change or delete any task
      or project tag. They get no Settings page, invitations, team management, mail, backups or
      SSO configuration, and are not subscribed to or notified about projects they aren't part of
- [x] Admins are always project admins: a Global or Workspace Admin's project membership is
      never below `admin`. Adding one to a project (the members form, a dropped member chip, the
      API or MCP) stores `admin` whatever role was asked for; the Members card shows their role
      locked to Admin and the form's role picker locks to Admin once one is chosen; the member
      list carries each member's `systemRole`. Promoting a user to either admin role raises any
      lower membership they already hold, and a new migration (`017_admin_project_roles.sql`)
      raises existing ones
- [x] Global Admin: the existing `admin` system role is shown as "Global Admin" everywhere it is
      named (the team list's and invitation form's role pickers, the invitation sign-up page, the
      user guide), and its stored value becomes `global_admin`. The same migration that adds
      `workspace_admin` rewrites every `users` and `invitations` row from `admin` to
      `global_admin` and replaces both `system_role` CHECKs with (`global_admin`,
      `workspace_admin`, `member`), so an existing database keeps its admins and its pending admin
      invitations, and a fresh install gets the new values. The API, the MCP tools' user shape and
      every role check in the backend and frontend use `global_admin`; nothing accepts `admin` as a
      system role afterwards. Project roles keep the value and name `admin`: only the system role
      is renamed. Only a Global Admin can give or take the Workspace Admin or Global Admin role,
      and can invite someone as either; no one can change their own role, as today
- [x] Tests: project tags and task tags stay separate (name collision, neither appears in the
      other's picker or filters), primary tag set on first add, changed, and promoted on removal
      and on tag delete, projects drawn in the primary tag's colour and neutral with a dotted
      outline when untagged, the migration from a database with `color_tag` loads (added to the
      expected list in `backend/tests/postgres.test.ts`), roadmap filtering by tag, by member
      and by both, hidden projects' dependency arrows hidden, tag drop and member drop add once
      and are refused without the needed role, a chip drag never moves a project, the focus view
      picker can do everything the drags do, and live updates and activity entries for both; a
      Workspace Admin reads and edits a project they aren't a member of, manages its members and
      archives it, sees every project on the roadmap, Archived page, Team Overview and search, is
      refused Settings, invitations and role changes, and is invited and promoted by a Global
      Admin only; admins added as viewer or editor are stored as admin, promotion raises existing
      memberships, and the migration raises them on an existing database; a test rebuilds the
      previous schema with an `admin` user and a pending `admin` invitation, runs `migrate`, and
      checks both become `global_admin`, the user still reaches Settings and the invitation still
      signs up a Global Admin, and the CHECK refuses `admin`;
      "Global Admin" labels the system role while project roles still read "Admin"

Chosen with the user: the filter bar sits on the roadmap next to the zoom pill and both filters
and accepts drags; the first tag is primary and another can be chosen; untagged projects are
neutral with a dotted outline; a dropped member is added, not made owner. Chosen on the user's
behalf: the dropped member's role is `editor`; project tags are managed on the Profile page next to
task tags; the per-project colour and its column are dropped rather than kept as a fallback, so
existing projects lose their colour until tagged; project tags are not searchable from the search
bar in this phase. Roles: asked for by the user, a Workspace Admin who can read and modify all
projects, and the admin role renamed "Global Admin". Chosen on the user's behalf: a Workspace
Admin acts as project `admin` everywhere (so can also manage members, archive and delete) and can
moderate tags, but has none of the Global Admin's workspace settings; only a Global Admin assigns
system roles. Asked for by the user: the rename also changes the stored value to `global_admin`,
with a migration converting existing users and invitations. This plan has no §14
Decisions section, so the entry is recorded here.

**Deliverable**: Projects carry their own tags, separate from task tags, and are coloured by their
primary tag (neutral with a dotted outline when untagged). The roadmap has a filter bar of
project tag and member chips that filters the projects shown, and dragging a chip onto a project
tags it or adds the member. A Workspace Admin can read and modify every project, and the admin
role is shown as Global Admin.

### Phase 6.27: Multiple workspaces (between Phases 6.26 and 7)

The app holds several workspaces, each with its own roadmap, shared backlog, tags, members and
working calendar. A dropdown at the start of the header's breadcrumb switches between the user's
workspaces, and the Global Admin creates new ones there. My board belongs to the user, not to a
workspace, and is the way a task moves from one workspace to another.

- [x] Workspaces: a `workspaces` table (name unique regardless of case, created by, when created)
      and `workspace_members` (workspace, user, role `admin` or `member`, when added). Projects,
      shared backlog tasks and their saved order, task tags and project tags each belong to one
      workspace (`workspace_id`, not null). My board tasks belong to no workspace. Mail, backups,
      SSO, the version and the notification template stay app-wide
- [x] Existing data: a new migration creates a workspace named "Default", moves every project,
      backlog task and tag into it and makes every current user a member of it. Users with the
      `workspace_admin` system role become `admin` members of it, and the system role CHECK on
      `users` and `invitations` narrows to (`global_admin`, `member`), the migration rewriting
      any remaining `workspace_admin` rows (pending invitations included) to `member` plus an
      admin membership of "Default". Where several users are Global Admins, the earliest created
      keeps the role and the others become `member` plus an admin membership of "Default"; the
      same applies to pending Global Admin invitations. The working calendar and time zone move
      from the app-wide settings onto "Default". Safe on a fresh install, which gets one empty
      "Default" workspace
- [x] Workspace switcher: the first item in the header's breadcrumb, before the page label, shows
      a badge with the current workspace's initials (the first letters of its first two words, as
      "MP" for "My Project", or the first two letters of a one-word name) and a chevron, with the full
      name as its tooltip and accessible name, separated from the page by the breadcrumb's chevron. It opens a dropdown listing the
      user's workspaces alphabetically with a tick on the current one, then "New workspace…" (the
      Global Admin only) and "Manage members…" (the Global Admin and that workspace's admins). It is
      fully keyboard operable (arrow keys, Enter, Escape) and the list scrolls when long. It shows
      on every page, My board included, where it picks the workspace that tasks moved off the board
      land in. On the project-coloured header it takes the header's text colour
- [x] Current workspace: switching changes the roadmap, backlog, Team Overview, Archived and
      search to that workspace, closes an open project focus view and goes to the same page in
      the new workspace. The choice is remembered per user on the server
      (`users.current_workspace_id`), so it follows them across devices and sessions. URLs don't
      carry the workspace: opening a link to a project, task or backlog item in another of the
      user's workspaces switches to it first; one the user can't see shows the usual not-found
      state
- [x] One Global Admin: there is exactly one Global Admin at any time, enforced in the database (a
      unique partial index on `users` where `system_role = 'global_admin'`). The bootstrap
      account (`INITIAL_ADMIN_EMAIL`) is the first Global Admin. No one can be invited as Global
      Admin or given the role through the team list, and the Global Admin's account can't be
      deactivated or deleted while it holds the role
- [x] Deleting users: the Global Admin can permanently delete a deactivated account from Settings >
      Team (a red bin on its row, after a confirmation; `DELETE /api/users/:id`). Their My board
      goes, tasks they owned become unassigned, projects they still own pass to the Global Admin,
      and their comments and activity stay under "Former member". The Global Admin's own account
      can't be deleted, and the deletion is written to the activity log
- [x] Transferring Global Admin: the Global Admin can hand the role to another active user from
      Settings > Team ("Transfer Global Admin…" on that user's row). A confirmation names the
      user and asks for the Global Admin's password; one transaction makes the new user Global
      Admin and the old one `member`, keeping admin memberships of every workspace so they don't
      lose access (the new Global Admin can remove them). The new Global Admin is notified in-app
      and by email, the transfer is written to an activity log, and the old Global Admin's
      Settings page closes. No one else can start a transfer
- [x] Creating workspaces: only the Global Admin. "New workspace…" opens a dialog asking for a
      name (unique, case-insensitive) and switches to the new, empty workspace with its creator as
      an `admin` member. Settings gains a Workspaces section (the Global Admin) to create, rename
      and delete workspaces. A workspace can be deleted only when it has no projects (archived ones
      included) and no backlog tasks, and never the last one; deleting removes its tags and
      memberships after a confirmation
- [x] Workspace membership: a user sees a workspace only if they are a member of it; the Global
      Admin sees and can enter every workspace without being a member. "Manage members…" opens a
      dialog listing the workspace's members with their role, an add field picking from existing
      users, and remove buttons. The Global Admin and the workspace's admins can add and remove
      members and make a member a workspace admin; only the Global Admin can take the admin role
      away or remove another workspace admin, and no one can change their own role. Removing a
      member removes their project memberships and subscriptions in that workspace; tasks they own
      keep their owner. Project member and owner pickers, mentions and Delegate offer only the
      workspace's members
- [x] Workspace Admins per workspace: the Workspace Admin is now a role on a workspace, not a
      system role. A user can be admin of several workspaces and a plain member of others. In a
      workspace they administer they keep every power the Workspace Admin role has today (admin
      on every project, the roadmap, Archived, Team Overview and search show every project, tag
      moderation); in others they are an ordinary member. They still get no Settings page. The
      team list shows each user's workspaces and their role in each, and marks the Global Admin;
      it has no system role picker, since the only system role change is a transfer
- [x] Invitations: the Global Admin invites someone into one or more workspaces, each as member or
      admin. A workspace admin can invite someone into the workspaces they administer, as a member
      or as another workspace admin, from an "Invite by email" field in "Manage members…", and can
      also add the invitation to projects in those workspaces with a project role (viewer, editor or
      admin), from the same dialog or from a project's Members card, where entering an email that
      has no account offers to invite it. The invitation stores its workspaces and projects, and
      sign-up adds those memberships; an invitation to an existing account's email instead adds the
      memberships directly. An invited workspace admin is admin on every project in that workspace,
      so a project's Members card stores them as `admin` whatever role was picked. Workspace admins
      can't invite anyone as Global Admin or into a workspace they don't administer, and can see and
      revoke only the pending invitations they sent; the Global Admin sees all of them in Settings.
      A user with no workspaces (all memberships removed) sees an empty state on the roadmap and
      backlog asking them to contact an admin; My board and the Profile page still work
- [x] Per-workspace settings: Working weekends and the time zone move to the workspace; Settings >
      General edits the current workspace's values. Each workspace's phases, project dates,
      auto-shift, due status and reminder notifications use its own calendar and time zone.
      Reminders on My board tasks use the time zone of the user's current workspace
- [x] Per-workspace pages: the roadmap, shared backlog, Team Overview (the workspace's members and
      their tasks in it) and Archived (the workspace's archived projects and tasks, plus the
      user's own archived My board tasks) show only the current workspace. Search returns the
      current workspace and the user's My board. Project dependencies, phase dependencies and
      subscribers never cross workspaces, since a project lives in exactly one; moving a project
      to another workspace is not part of this phase
- [x] My board outside workspaces: My board is tied to the user and shows the same tasks whatever
      workspace is selected. "My board" (dock, "..." menu, task sheet) moves a task from any
      workspace onto it as today. "Backlog" and "Roadmap" on a My board task move it into the
      current workspace's backlog, or a project and phase in it, so switching workspace and then
      moving the task is how a task goes from one workspace to another. Its sub-tasks, comments,
      attachments and activity log go with it; subscribers who aren't members of the destination
      workspace are dropped; links to tasks the viewer can't see show as "In another workspace"
- [x] Tags follow the task: each user has a personal task tag list for My board, managed on the
      Profile page next to the workspace's task tags. A task moved onto My board has each of its
      workspace tags replaced by the user's personal tag of the same name (matched regardless of
      case, created with the same colour when missing); a task moved into a workspace has each
      personal tag replaced by that workspace's tag of the same name, created when missing. Tasks
      already on My board before the upgrade have their tags converted the same way. My
      board's filter bar and a My board task's Tags picker use the personal tags; everywhere else
      uses the current workspace's tags. The Kanban filter bar, chip drags and Members section
      stay the same in all three Kanban views
- [x] Across workspaces: the sidebar's Pinned group shows the user's pins from every workspace and
      My board, each labelled with its workspace when not the current one; notifications come
      from every workspace the user belongs to, labelled the same way. Opening a pin or
      notification from another workspace switches to it
- [x] API, live updates and MCP: `GET/POST/PATCH/DELETE /api/workspaces`,
      `GET/POST/PATCH/DELETE /api/workspaces/:id/members`, `PUT /api/me/workspace`; project,
      backlog, tag, Team Overview, Archived and search endpoints act on the current workspace (or
      an explicit `workspaceId`) and refuse workspaces the user isn't in. Live updates reach only
      the workspace's members (My board updates only their owner). The MCP tools act across the
      key owner's workspaces: project and task payloads carry `workspaceId`, list tools take an
      optional `workspaceId`, and creating a project or backlog task uses the current workspace
      unless one is given. Workspace and membership changes are written to an activity log
- [x] Version: `APP_VERSION` (`packages/shared/src/version.ts`) goes from `0.9.4.1` to `0.10.0.0`,
      shown in the sidebar, with the places that assert it updated
- [x] Tests: the migration from the previous schema (added to the expected list in
      `backend/tests/postgres.test.ts`) puts every project, backlog task and tag in "Default", makes
      every user a member, turns `workspace_admin` users and pending invitations into admins of
      "Default", narrows the role CHECK and moves the calendar and time zone, and the app still
      loads, and with several Global Admins keeps only the earliest; a second Global Admin is
      refused by the database, the invite form and the team list; a transfer needs the password,
      swaps the roles in one step, keeps the old Global Admin's workspace access, notifies the new
      one, and can't be started by anyone else; the Global Admin can't be deactivated or deleted;
      only the Global Admin creates, renames and deletes workspaces, and a workspace with projects
      or the last one can't be deleted; a non-member can't read a workspace's projects, backlog,
      tags or search results through the API or MCP; workspace admins add and remove members and
      make members admins, but can't demote or remove another admin, and are admins only in their
      own workspaces; removing a member drops their project memberships; invitations add workspace
      memberships; a workspace admin invites into their own workspaces and their projects as member
      or workspace admin, sign-up adds the workspace and project memberships (an invited admin as
      project `admin`), an invitation into a workspace they don't administer or as Global Admin is
      refused, and they see and revoke only their own invitations; inviting an existing account's
      email adds the memberships directly; switching changes the roadmap, backlog, Team Overview,
      Archived and search, is remembered across sessions, and a link into another workspace switches
      to it; each workspace uses its own calendar and time zone; My board shows the same tasks in
      every workspace; a task moved onto My board and back out lands in the current workspace with
      its sub-tasks, and its tags are mapped by name to personal tags and to the destination's tags
      (created when missing); pins and notifications from other workspaces show and switch; the
      switcher shows the workspace's initials with its full name on hover, scrolls with many workspaces, and is keyboard operable

Asked for by the user: workspaces live in a dropdown as the first breadcrumb item, shown as a badge of the workspace's initials ("MP" for My Project); only Global
Admins create workspaces; workspace admins are assigned to workspaces; the roadmap and shared
backlog belong to a workspace while My board is tied to the user and is how a task moves between
workspaces; users see only workspaces they are members of; project tags, task tags, Team
Overview, Archived, the working calendar and the time zone are per workspace; a task's tags are
copied by name between the workspace and the user's personal tags; pins span all workspaces;
existing data goes into a workspace named "Default"; workspace admins can invite users, members
or other workspace admins, to their own workspaces and projects; there is a single Global Admin,
who can transfer the role to someone else; the version becomes 0.10.0.0. Chosen on the user's
behalf: the Workspace Admin system role becomes a per-workspace role, so a user can be admin of
one workspace and a member of
another; workspace admins can also promote existing members to admin, but only the Global Admin
demotes or removes a workspace admin; a transfer asks for the password
and leaves the old Global Admin as admin of every workspace; on upgrade the earliest-created
Global Admin keeps the role and the others become admins of "Default"; inviting an existing
account adds the memberships directly; the current workspace is stored per user rather than in
the URL; mail, backups, SSO and the notification template stay app-wide; a workspace can be
deleted only when empty; moving a project between workspaces is out of scope; My board reminders
use the current workspace's time zone.

**Deliverable**: The Global Admin creates workspaces from a dropdown at the start of the header's
breadcrumb, and every user switches between the workspaces they belong to there. Each workspace
has its own roadmap, shared backlog, tags, members, admins and working calendar, while My board
follows the user across workspaces and carries tasks, with their tags, from one workspace to
another. There is one Global Admin, who can transfer the role to another user. The app reports
version 0.10.0.0.

### Phase 6.28: Compact header, theme button, workspace switching and Settings tabs (short, between Phases 6.27 and 7)

The header's left end gets tighter: the environment label is shortened, the workspace badge moves
next to the app's name, the search box shrinks to a short "Search" field, and the theme moves
from the Profile page to a single button beside the user's badge. The browser tab names the
workspace, a workspace switch animates smoothly, and Settings splits into Global and Workspace
tabs.

- [x] Shorter environment label: the label under the app's name reads "DEV MODE" on a development
      instance and "STG MODE" on staging (was "Development Mode" and "Staging Mode", shown in
      capitals). Its colours, white pill and hover text are unchanged, and production still shows
      no label
- [x] Workspace badge after the divider: the divider sits between the app's name block and the
      workspace switcher, which opens the breadcrumb with no "›" between it and the page label
      (the switcher is a control, not a step). The switcher keeps its full-name tooltip, its
      dropdown and keyboard operation, and it does not shrink. Its badge holds one initial per
      unique word of the name, from one to three ("Default" → "D", "My Project" → "MP",
      "Research and Development Team" → "RAD"; words repeated in any case count once), where it
      was two letters before. From 1024px wide the workspace's full name shows
      beside the badge, truncated with an ellipsis past 12rem; narrower windows show the badge
      alone
- [x] Tighter left end: the logo, name and label take only the width they need, with the same gap
      between each of them and before the divider (the breadcrumb's extra left margin goes), so
      the breadcrumb gains the space. Nothing is clipped at any width, and the
      label is never wider than the name above it
- [x] Small search box: the header's search box is 10rem wide (was up to 28rem) and its
      placeholder reads just "Search" (was "Search tasks, tags, projects, phases"). The input's
      `aria-label`, its shortcut tooltip, Ctrl+F and "/", and the filter chips are unchanged. While
      it is open the box grows leftwards over the breadcrumb to the results panel's width (28rem,
      at most the window less 2rem), and the panel matches it; its slot in the header stays small,
      so nothing shifts. Below 900px it still folds into the magnifier icon
- [x] Theme button: one icon button in the header, directly right of the user's avatar and name
      and before the sign-out button, cycles Light → Dark → Device → Light on each click. Its icon
      shows the current setting (sun, moon, monitor), and its tooltip and `aria-label` name the
      current setting and the next one ("Theme: Dark. Switch to Device"). Each click saves the
      preference to the account as the Profile page did, the page theme changes at once, and a
      failed save shows an error toast and leaves the theme as it was. It uses the header's quiet
      icon style, like the sign-out button, so it reads on every project colour
- [x] The Appearance section leaves the Profile page, since the header button replaces it
- [x] Workspace in the tab title: inside the app the browser tab's title ends with the current
      workspace's name in place of "Powerscape" ("Task X < Project Y – Marketing"), and follows a
      switch. Until the workspace loads, for someone in no workspace, and on the sign-in pages it
      still ends with "Powerscape"
- [x] Workspace switch animation: on every page, a switch from the switcher, a pin or a
      notification first fades the page out with the old workspace's content, then switches (the
      page area is blank meanwhile), then the page rises in with the new workspace's (a
      cross-fade with reduced motion). The old page never shows emptied or new data while it
      leaves. The badge's initials roll up to the new workspace's. A failed switch shows the page
      again with an error toast. Following a link that switches workspace keeps the page as it is
- [x] Deleting the current workspace from Settings refreshes what Settings shows in place: its data
      refetches in the background rather than blanking
- [x] Settings tabs: Settings has a Global and a Workspace tab, in a pill at the right of its title.
      Global (the default) holds the admin's account, Workspaces, Mail, the notification template,
      Backups, Invitations and Users; Workspace holds the current workspace's General settings
      (working weekends, time zone), with the workspace's name in the tab's tooltip. The open tab
      is in the URL (`?tab=workspace`), and the arrow keys move between the tabs. A highlight
      slides between the tabs and the panel slides in from its tab's side (a cross-fade with
      reduced motion). The header's breadcrumb ends with the open tab ("Settings › Workspace"),
      which slides in as it changes
- [x] Changing a member's role: in Manage members… each member's role is a Member/Admin picker
      wherever the signed-in user may change it, replacing the make-admin and take-away-admin
      icon buttons, and someone can be added straight in as an admin. Nobody grants a role above
      their own: a workspace admin can make a member an admin but sees an admin's role as a
      badge (only the Global Admin takes it away), and nobody changes their own role. The server
      already enforces these rules
- [x] Settings for workspace admins: an admin of the current workspace sees Settings in the
      sidebar and the `g` `s` shortcut and opens it, showing only the Workspace tab's content (no
      tab pill; the breadcrumb reads "Settings › Workspace"), and changes the workspace's working
      weekends and time zone. The server lets the workspace's admins change its calendar and zone;
      the app-wide email switch stays the Global Admin's. A plain member who opens /settings lands
      on the roadmap, and so does a workspace admin who switches to a workspace they are only a
      member of while on Settings
- [x] Version 0.10.1.0: the app reports version 0.10.1.0 (`APP_VERSION`, shown in the sidebar),
      and the tests that assert the version are updated
- [x] Tests: the label text per environment and none in production; the search box shows the
      "Search" placeholder and grows to the panel's width while open, back to small when closed;
      the theme button names the current and next setting from each one, saves each click,
      applies it to the page, and reverts with a toast on a failed save; the Profile page no
      longer shows Appearance; the tab title ends with the workspace's name and follows a switch,
      with "Powerscape" on the sign-in pages; a switch hides the page, is sent only after the
      fade, then replays the transition and rolls the badge, on the roadmap and My board alike; a
      pin's switch replays it and a followed link doesn't; a failed switch shows the page again;
      the full name beside the badge; Settings opens on Global, the Workspace tab shows only
      General and is kept in the URL, and the arrow keys switch tabs; the breadcrumb ends with the
      open Settings tab, comes after the workspace switcher with no chevron before the page, and
      adds nothing on other pages; the role picker shows where the user may change the role and a
      badge elsewhere, saves the change, and adding as admin works; a workspace admin gets the
      Settings shortcut, sees only the workspace's settings with no tabs and changes them, while
      a member is sent to the roadmap; on the server a workspace admin changes the calendar and
      zone of their workspace only, never the email switch; the version reads 0.10.1.0

Asked for by the user: rename "DEVELOPMENT MODE" to "DEV MODE" and "STAGING MODE" to "STG MODE";
use the space up to the divider better; move the workspace badge before the divider; move the
appearance toggle (light, dark, auto) to the header, right of the user profile badge, as one
button that cycles through the three modes; make the search bar much smaller, reading just
"Search", growing to the search panel's size when activated; show the workspace name in the
window tab in place of "Powerscape"; animate switching workspace on every page, without the
glitch of the page refreshing as it leaves; show the full workspace name beside the badge unless
the window is short of space; separate the global admin settings and the workspace settings into
their own tabs; let the Global Admin and workspace admins change an active user's role without
granting a higher privilege than their own; let workspace admins see and manage Settings ›
Workspace; put the header divider between "Powerscape" and the workspace selector with no "›"
after the workspace; make the workspace badge up to three letters, one per unique word, at least
one; bump the version to 0.10.1.0. A per-person Workspaces dialog in Settings ›
People was built and then removed at the user's request, as Manage members… already covers it. Chosen on the user's behalf: the cycle order is Light, Dark, Device (the "auto" mode
keeps its current name, Device); the button sits between the profile badge and the sign-out
button, so sign-out stays at the far right; the Profile page's Appearance section is removed
rather than kept alongside; the theme has no keyboard shortcut; the open search box overlays the
breadcrumb rather than pushing it aside; a followed link keeps its page without a transition; the
name shows from the 1024px breakpoint, like the user's name in the header; Invitations stays on
the Global tab, since an invitation can grant several workspaces; the Workspace tab holds only
General for now (members are managed from the switcher, tags on the Profile page); workspace
admins and the Global Admin change roles and memberships in Manage members…; a workspace admin's
Settings has no tab pill, since it would hold a single tab.

**Deliverable**: The header shows "DEV MODE" or "STG MODE" under the name, the workspace badge
beside the name before the divider with no wasted space, a small "Search" box that widens to its
results panel while in use, and a single button right of the user's badge that cycles the theme
through Light, Dark and Device. The workspace's name shows beside its badge and in the browser
tab, switching workspace fades every page smoothly to the new workspace, Settings splits into
Global and Workspace tabs, and workspace admins manage their workspace's settings and roles. The app reports version 0.10.1.0.

### Phase 6.29: Rescheduling limited to project owners and admins (short, between Phases 6.28 and 7)

Changing a project's or a phase's dates becomes a privilege of the project's owner and admins.
Editors keep editing the project, its phases and its tasks, but can no longer move them in time.

- [x] Who may reschedule: a project's owner, its project admins, an admin of its workspace and the
      Global Admin (everyone whose effective project role is `admin`). Project editors and viewers
      can't, nor can subscribers. The rule covers the project's start and end dates and the dates
      of each of its phases, and doesn't apply to My board or the shared backlog, which have none.
- [x] Every way of rescheduling checks it: dragging a project bar on the roadmap or nudging it with
      the arrow keys, the Schedule card's dates and its "Reschedule" button in the project view,
      the Schedule dialog (phase and project dates), adding a phase dated before the project starts
      (which moves the project's start), the offer to extend the project when a phase's end passes
      it, and the matching endpoints and MCP tools (`POST /api/projects/:id/move`,
      `POST /api/phases/:id/move`, `POST /api/projects/:id/phases/schedule`, `create_phase`,
      `apply_project_move`, `apply_phase_move`). The server refuses anyone else with 403 "Only the
      project owner or an admin can reschedule"; through MCP the refusal names the project's owner,
      as the MCP date rule already did. Previews (`…/move/preview`, `…/schedule/preview`,
      `preview_project_move`, `preview_phase_move`) stay open to editors since they write nothing;
      the MCP previews report `canApply: false` to them.
- [x] What others see: for a user who can't reschedule, project bars on the roadmap don't drag or
      move with the arrow keys (no grab cursor, and the bar's label says "only the project owner or
      an admin can reschedule"); the Schedule card shows its dates read-only with no "Reschedule"
      button and the note "Only the project owner or an admin can reschedule."; the Schedule dialog
      opens read-only for an editor, with the same note in place of Compact and Expand, no pin
      controls and a Close button in place of Save dates; and when a phase change of theirs would
      pass the project's end, the confirmation notes it instead of offering to extend. Every other
      edit (titles, descriptions, tasks, phase names, new phases inside the project's dates,
      dependencies) keeps its current rights.
- [x] Auto-shift still follows: a move made by someone allowed to reschedule the moved project or
      phase still shifts its dependent projects and phases, even ones the mover couldn't
      reschedule directly, so dependency links are never left broken. Undoing a project move needs
      reschedule rights on at least one of its projects (the one moved) and a view of the rest,
      whose phases and reminders follow the undo.
- [x] Tests: on the server, an owner, a project admin, a workspace admin and the Global Admin can
      preview and apply project and phase moves and save the Schedule, while an editor, a viewer
      and a subscriber get 403 for moves, the Schedule and a phase dated before the project, and
      nothing changes; an editor can still preview, rename the project and a phase, add a phase
      inside the project's dates and add tasks; a permitted move still shifts a dependent project
      the mover only views, and undo puts both back; undo is refused once the mover is demoted to
      editor; the MCP move tools refuse an editor's date change with the owner named; in the app an
      editor's roadmap bar isn't movable and its label says who can move it, and the Schedule
      dialog opens read-only for an editor (note, no Save dates, clicking a day pins nothing) while
      an admin's pins and saves

Asked for by the user: only project owners or admins can reschedule projects or phases, including
through the "Reschedule" option within the project. Chosen on the user's behalf: "admins" means
the project's admins, the workspace's admins and the Global Admin; the project's members with the
editor role lose rescheduling but keep every other edit; auto-shift still moves dependents the
mover has no rights over, since refusing the move would block owners on links to others' projects;
the move lock stays as it is and applies on top of this rule; date fields are shown read-only with
a note rather than hidden, so users can still see the schedule; previews stay open to editors, as
the MCP preview tools already reported `canApply: false` to them; adding a phase dated before the
project's start counts as a reschedule, since it moves the project's start. The roadmap has no
draggable phase blocks, so only project bars needed the guard.

**Deliverable**: Only a project's owner and admins (project, workspace or Global) can move a
project or its phases in time, from the roadmap, the project's Schedule card and dialog, the API or
the MCP tools; editors see the dates read-only and keep every other edit.

### Phase 6.30: Phase creation rights, move warnings and sub-task polish (short, between Phases 6.29 and 7)

Bug fixes and quality-of-life changes collected from the Powerscape project's "Bugs" phase
(rollups 0.10.5.1 and 0.10.6.0): who may create phases, a warning for moves a user can't make,
fuller sub-task titles in the task sheet, a more compact sub-task row, tag handling in MCP and no
tags on sub-tasks.

- [x] Creating phases: only a project's owner and its admins (effective project role `admin`) can
      add a phase. Editors, viewers and subscribers can't: the "Add phase" controls in the project
      view, the roadmap and the Schedule dialog are hidden or disabled with the note "Only the
      project owner or an admin can add phases.", and `POST /api/projects/:id/phases` and the MCP
      `create_phase` tool refuse them with 403 (MCP names the project's owner). Renaming a phase,
      editing its description and every task edit keep their current rights.
- [x] Move warning: when a user without rescheduling rights tries to move a project (dragging its
      bar on the roadmap, the arrow keys, or a Reschedule action), the move doesn't start silently
      into nothing: a short toast says "You don't have access to move this project. Only the
      project owner or an admin can reschedule it." and names the owner. The bar snaps back and
      nothing is written. The same warning replaces any bare 403 the user would see from a move
      made some other way.
- [x] Sub-tasks in the task sheet wrap and show their full title: a long sub-task title in the
      task sheet (`TaskSheet.tsx`) wraps onto as many lines as it needs instead of truncating, and
      the row grows with it. The card's own sub-task rows keep truncating with a `title` tooltip.
- [x] Compact sub-task rows: the status toggle of a sub-task is smaller and the row's content
      starts further to the left (less indent and padding), so titles get more room, on the card
      and in the task sheet. The toggle's hit area stays large enough to click and the focus ring
      isn't clipped.
- [x] MCP tags: `set_task_tags` and `create_task` prefer a workspace's existing tags: a tag name
      that matches an existing one (case-insensitively) uses it instead of creating a near
      duplicate, and the tool descriptions tell the client to call `list_tags` first. When a new
      tag is genuinely recommended, the client can create it by passing its name (and optionally a
      colour); creating a tag is allowed to the same roles that can create one in the app, and a
      refused user gets the reason. The result says which tags were reused and which were created.
- [x] No tags on sub-tasks: tags apply to top-level tasks only. The task sheet and the card's
      menu hide the Tags picker for a sub-task, tag chips dropped onto a sub-task row aren't
      accepted, `PATCH`/tag endpoints and the MCP tag tools refuse a sub-task with a clear 400, and
      a sub-task's tags are ignored in filters and search (a sub-task is matched through its
      parent's tags). Existing tags on sub-tasks are removed by a new migration.
- [x] Tests: on the server, an editor, a viewer and a subscriber get 403 creating a phase through
      the API and MCP, while the owner, a project admin, a workspace admin and the Global Admin
      can; MCP `set_task_tags` reuses a case-insensitive match, creates a new tag when asked and
      reports both; tagging a sub-task is refused with 400 through the API and MCP; the migration
      clears tags from existing sub-tasks and is safe on a fresh install and in
      `backend/tests/postgres.test.ts`; in the app a non-owner's drag of a project bar shows the
      warning and writes nothing, the add-phase controls are hidden for an editor, a long
      sub-task title wraps in the task sheet, and the Tags picker and the tag drop target are
      absent on sub-tasks

Asked for by the user: only project owners may create phases; a warning when moving a project the
user has no access to; sub-tasks in the task sheet wrap and show the full title; a smaller
sub-task status toggle shifted left; MCP prefers existing tags and can create a new one when
recommended; tags disabled on sub-tasks. Chosen on the user's behalf: "owners" includes the
project's admins, the workspace's admins and the Global Admin, matching Phase 6.29, so an admin
who can already reschedule isn't locked out of adding a phase; the move warning is a toast rather
than a dialog; "disabled" means removed and refused rather than greyed out, and existing tags on
sub-tasks are deleted by migration since a sub-task has no tag display left; MCP tag creation is
by name on the existing tag tools rather than a new tool; the card's sub-task rows keep their
single-line truncation while the task sheet wraps.

Decided while building: an editor sees the canvas's "Add phase" toolbar button (and its "…" menu
entry) disabled, with the note as its tooltip, while the add-phase column is hidden; viewers see
neither. The app has no add-phase control on the roadmap or in the Schedule dialog, so only the
project view changed. The move warning names the owner from the team list ("Only the project
owner (Bea) or an admin…"), and a drag warns once it travels, so a plain click still opens the
project. MCP `set_task_tags` and `create_task` take `tagIds` and a `tags` list of names (with an
optional colour, the app's accent when left out); their results carry `tags: { reused, created }`.
A tag dragged onto a sub-task row is turned away rather than passed to the card. Nesting a task
under another drops its tags in the same batch, so undo brings them back. Filters and search
match a sub-task through its parent's tags.

**Deliverable**: Only owners and admins can add phases, a user who can't move a project is told
why, sub-task titles read in full in the task sheet, sub-task rows are tighter, MCP clients reuse
or create tags sensibly, and tags live on top-level tasks only.

### Phase 6.31: Unscheduled phases (short, between Phases 6.30 and 7)

A new phase has no dates until a project's owner or admin schedules it. Today a phase gets dates
the moment it is added (the working day after the previous phase ends), so adding a phase quietly
lays out the roadmap. With this phase, adding a phase and scheduling it are separate steps, and
scheduling stays with the people who may reschedule (Phase 6.29).

- [x] New phases are unscheduled: every phase added to a roadmap project, a new project's first
      phase included, is created with no start or end date. `POST /api/projects/:id/phases` and
      the MCP `create_phase` tool no longer take dates and refuse `startDate`/`endDate` with a 400
      that points to scheduling. A new migration lets `project_phases.start_date` be null and
      checks that a phase has both dates or neither; existing phases keep their dates. My board
      columns and the backlog's phase keep their stored placeholder dates and stay undated as
      before.
- [x] Scheduling: an unscheduled phase gets its dates only through an explicit schedule by the
      project's owner or an admin (the Phase 6.29 rule): the project's Schedule dialog, which
      lists unscheduled phases with an "Unscheduled" label and empty date fields, and the MCP
      `preview_phase_move` / `apply_phase_move` tools, which need both `startDate` and `endDate`
      for a phase that has none. Scheduling works like any phase date change: it may offer to
      extend the project, and it can be undone. Once scheduled, a phase can't be made unscheduled
      again.
- [x] Unscheduled phases in the app: the phase header in the focus view and its row on the roadmap
      say "Unscheduled" where the dates would be, with no sub-bar and no slot on the phase
      ruler; such a phase is always On track (no escalation badge, no overdue notification) and
      never moves the project's start or end. A project move or a dependency shift leaves it
      unscheduled. Its tasks and their reminders work as usual.
- [x] No chains until scheduled: an unscheduled phase can't depend on, or be depended on by,
      another phase. Its chain handle is hidden, it isn't offered as a drop target, and
      `POST /api/phases/:id/dependencies` and MCP `add_phase_dependency` refuse it with a 400
      ("Schedule this phase before linking it").
- [x] Tests: on the server, a phase created through the API or MCP has no dates, dates on create
      are refused with 400, an owner or admin schedules it through the Schedule endpoint and
      `apply_phase_move` (both dates required) and an editor can't, a dependency to or from an
      unscheduled phase is refused, a project move, auto-shift and the reminder job skip
      unscheduled phases, and its escalation is On track; the migration is safe on a fresh
      install and on an existing database (`backend/tests/postgres.test.ts`); in the app a new
      phase shows "Unscheduled" in the focus view and on the roadmap with no sub-bar, the
      Schedule dialog schedules it, and its chain handle is absent

Asked for by the user: phases are always unscheduled when created and have to be explicitly
scheduled by owners or admins; a new project's first phase is unscheduled too; unscheduled phases
can't be chained until they are scheduled. Chosen on the user's behalf: dates on create are
refused rather than silently ignored, so an MCP client learns to schedule separately; scheduling
uses the existing Schedule dialog and phase move tools rather than a new action; a scheduled phase
can't be unscheduled again (not asked for); My board and backlog phases keep their placeholder
dates, as they were never scheduled.

Decided while building: the Schedule dialog lists unscheduled phases under the dated ones with a
dashed "Unscheduled" row; pinning a day gives the selected one its first dates, and Expand
includes unscheduled phases, so one click can lay out every phase. On the roadmap an unscheduled
phase is a dashed "Name · Unscheduled" line from the project's start. The activity log says
"scheduled phase X for …" (and "unscheduled phase X" when that is undone). The MCP `create_phase`
tool no longer lists date inputs, so a call with dates is refused as an unknown argument.

**Deliverable**: Adding a phase never lays out the roadmap: new phases wait, marked Unscheduled,
until an owner or admin schedules them, and only scheduled phases take part in chains, auto-shift
and escalation.

### Phase 6.32: Team board, task ID and unscheduled styling (short, between Phases 6.31 and 7)

- [x] Team board: each workspace has one hidden project (`projects.is_team_board`, created on first
      open by `GET /api/team-board`, migration 023) that every workspace member can edit and
      workspace admins administer. It is laid out like My board (phases as undated columns, any
      editor can add a phase, no phase links, ruler, Schedule or subscribers) but uses the
      workspace's tags and members, so every Kanban rule applies (same filter bar, tag and member
      chips draggable onto tasks). Sidebar page "Team board" in the workspace group, go-to key `m`.
      It never shows on the roadmap, in project lists, the overview, reminders or overdue-phase
      notifications, and its project link opens `/team-board`. Its phases are always unscheduled
      (no dates, from the first one on; migration 024 clears the placeholder start). Its tasks keep
      their reminders.
- [x] Team board colour: a workspace's admins choose the colour the board wears (Settings >
      Workspace, `teamBoardColor` on the workspace settings, `workspaces.team_board_color`); the
      page and its sidebar link wear it for every member.
- [x] Moving tasks onto the Team board: the dock's "Team board" target, "Move to Team board" in the
      task's context menu and in the task sheet (`POST /api/tasks/:id/move-to-team-board`, MCP
      `move_to_team_board`). The task keeps its owner when they are in the workspace, else the
      mover owns it; sub-tasks go along; My board tags become the workspace's tags of the same name;
      it is one undoable batch. A task from another workspace goes through My board first. From the
      Team board a task moves on to My board, the backlog or the roadmap.
- [x] Search: "Team board" is the fourth search scope (Alt+4, Ctrl+F on the page starts there).
- [x] MCP: `get_team_board` (columns and tasks, filterable), `move_to_team_board`, and the
      `search` tool's `team-board` scope; `list_tasks` and `create_task` work with its projectId.
- [x] The task sheet shows the task's ID (`#id`) beside its Task / Sub-task label.
- [x] An unscheduled phase uses the neutral dotted outline of an untagged project: its roadmap line
      and its focus-view column both have a dashed border.
- [x] Tests: server (`teamBoard.test.ts`: one board per workspace, hidden from the roadmap, any member
      edits and reassigns, can't be scheduled, migration upgrade) and the app (Team board canvas has
      no links or Schedule, the go-to key, the page tab, the unscheduled outline).

### Phase 6.33: Per-tab live updates and sub-task pins and tags (short, between Phases 6.32 and 7)

- [x] Live updates skip only the tab that made the change. Every browser tab has an id
      (`frontend/src/api/clientId.ts`) sent as `X-Powerscape-Client` on every API request and as
      `?client=` on the live stream. The change announcement is now
      `[kind, actorUserId, audience, originClientId]`; the id is null for MCP calls and background
      jobs. Routing leaves out only the connection of the originating tab (it already refetched),
      so the same user's other tabs hear the change, and every tab hears an MCP write. Malformed
      ids are ignored.
- [x] The Archived page's queries are invalidated on every change kind.
- [x] A task made a sub-task keeps its pin (the Pinned group shows it once) and its tags. A
      sub-task can be pinned from its "..." menu, a pin on its row, its task sheet, or by dragging
      it onto the dock's Pin, and is unpinned when completed. Its kept tags are `keptTagIds` on
      `TaskDTO` (`tagIds` is always empty for a sub-task), shown greyed out only in its task
      sheet, never filtered or searched on (search and tag listings match top-level tasks only),
      and applied again if it is promoted. MCP shapes them as `keptTags`.
- [x] A dragged sub-task only drops on the dock actions its own menu has: Pin, Eliminate (Alt or
      Option) and, on the roadmap and Team board, My board. The other targets dim and refuse it.
- [x] Version 0.10.7.1.
- [x] Tests: server (`liveChanges.test.ts`: who hears an MCP or app write, `notificationHub` and
      `notifications` routing by tab, sub-task pins in `tasks.test.ts`, kept tags in
      `subtaskTags.test.ts` and `nestTask.test.ts`) and the app (`client.test.ts` sends the
      header, `TaskDock.test.tsx` sub-task drops, `SubtaskRows.test.tsx`, the Archived key in
      `useLiveSync.test.ts`).

### Phase 6.34: Fewer MCP round trips (short, between Phases 6.33 and 7)

The MCP tools mirrored one REST action each, so common jobs (a task with its sub-tasks, tagging
several tasks, getting oriented in a project) took many calls. This phase lets one call do them,
folds small tools together and trims what every call and tool listing costs.

- [x] `create_task` takes `subtasks` (title, description, owner, To do or Done) next to its tags,
      created in order under the new task in the same transaction. Sub-tasks or tags on a
      sub-task are refused.
- [x] `create_tasks`: up to 50 tasks in one project, each in its own phase with its own owner,
      tags and sub-tasks, all or none. Its approval (a `parentId` owned by someone else) is one
      summary for the whole call.
- [x] `update_task` adds and removes tags (`addTagIds`, `addTags` by name, `removeTagIds`,
      `removeTags` by name regardless of case) alongside its other fields, on top of the task's
      current tags. Names not on the task are ignored; adding tags to a sub-task is refused.
- [x] `update_tasks` takes the same change for every task in `taskIds` (`changes`), and/or
      `updates`, each task with its own fields (positions included), applied in order in one
      transaction. Tag changes work in both. Other users' tasks among them are one approval.
      `taskIds` without `changes` (or the reverse) is refused.
- [x] `"me"` for the key's user in owner fields (tasks, `update_project`), owner filters
      (`list_tasks`, the boards, `list_projects`, `search`) and subscriber users.
- [x] `whoami` returns the user's workspaces with the current one. `get_project` takes
      `include: ["phases", "tasks"]`: the phases as `list_phases` gives them, and the tasks
      compact (first 200; `list_tasks` pages the rest). `get_task` takes `includeComments`: the
      latest 20, as `list_task_comments` pages them.
- [x] `compact` on `list_tasks`, `get_my_board`, `get_team_board` and `get_backlog`: each task's
      id, title, status, owner, project, phase, tag names, reminder and sub-tasks only.
- [x] Fewer tools: `restore_task` and `restore_project` became `archive_task` and
      `archive_project` with `restore: true`; `remove_task_subscriber` and
      `remove_project_subscriber` became `set_task_subscriber` and `set_project_subscriber` with
      `remove: true`.
- [x] Shorter descriptions: only task write tools carry the approval rule, in one sentence (the
      server instructions keep it in full), and the date rule is one sentence. Tag inputs say to
      prefer existing names (matched regardless of case) instead of asking for `list_tags` first.
      The server instructions list the one-call options and `"me"`.
- [x] `preview_project_move` and `preview_phase_move` are read tools, so a read-only key can call
      them and clients may approve them without asking.
- [x] Server-side: `get_task` reads only its own sub-tasks, `list_projects` reads workspaces in
      parallel, project visibility checks run in parallel with one name query, and task pages
      find sub-tasks through a set.
- [x] README's MCP tool tables updated.
- [x] Version 0.10.8.0.
- [x] Tests: `mcpBatch.test.ts` (a task with sub-tasks and tags, refusals, `create_tasks` all or
      none, tag add and remove, uniform and per-task `update_tasks` with one approval, `"me"`,
      subscriber removal, `whoami` workspaces, `get_project` include, `get_task` comments,
      compact lists, a read-only key previewing a move), and the merged tools and short rules in
      `mcpWrite.test.ts`, `mcpWriteApproval.test.ts`, `liveChanges.test.ts` and
      `subtaskTags.test.ts`.

The user asked for fewer messages back and forth with the MCP server, and for every change the
review suggested. Chosen on their behalf: the removed tools are folded into existing names (no
aliases kept), `compact` is opt-in so default results are unchanged, and tool descriptions no
longer ask for `list_tags` first, so a near-duplicate name ("Bugs" beside "Bug") is created rather
than caught by a lookup.

**Deliverable**: An MCP client creates a task with its sub-tasks and tags, tags or re-sorts many
tasks, and loads a project's phases and tasks or a task's comments, each in one call.

### Phase 6.35: Tag settings, workspace visibility and roadmap members (bug-fix 0.10.8.1, between Phases 6.34 and 7)

- [x] All tag management moved from the user's Profile page to Settings.
- [x] The tag colour picker lines up with its field.
- [x] Every workspace member can see every project in the workspace.
- [x] Roadmap project rows show the project's members again: the ones with explicit editing
      rights.
- [x] Version 0.10.8.1.

**Deliverable**: Tags are managed in Settings, and every member sees the workspace's projects
and who can edit them.

### Phase 6.36: Quality of life: task panel, tags, dock and the roadmap column (0.11.0.0, between Phases 6.35 and 7)

Planned as 0.10.9.0 and grown into 0.11.0.0.

- [x] Task panel: the duplicate action buttons are gone (among them Make this a task, Move to
      another task…, Unlink sub-tasks and Move to roadmap, all still in the card's "…" menu). It
      keeps Save, with an Archive button to its left.
- [x] The pin button on cards is an indicator only: shown when the task is pinned, not clickable.
- [x] Tags wear vivid left-to-right gradients through neighbouring hues with an outline, with
      light text on all but clearly light tags.
- [x] Right-clicking anywhere on a task card opens its "…" menu at the cursor. Both share one
      menu, only as tall as its items, scrolling only when the window is too short.
- [x] The Team board's default colour is green (migration `025_team_board_green.sql`); the
      dock's colours are unchanged.
- [x] Phase views: the Horizontal and Vertical icons were swapped round. Horizontal now means
      phases as wide rows and Vertical means columns. Auto is the default: Horizontal in a
      landscape window, Vertical in a portrait one.
- [x] Dock: every view (focus view, My board, backlog, Team board) shows the same targets in the
      same order. The current view's target is greyed out, marked "you are here" and ignores drops.
- [x] Dock: Backlog, My board, Team board and Roadmap sit in one bordered group labelled **MOVE**,
      always shown. Order: Pin · Delegate · [MOVE → Backlog · My board · Team board · Roadmap] ·
      Archive.
- [x] Tag chips in the filter bars wear their tag's gradient, full when selected and faded when
      not; every colour swatch (new tag, tag picker, Settings > Tags, profile colour) is a gradient.
- [x] Member chips in the filter bars use the member's profile colour in the same gradient style.
      Owner avatars on cards, sub-task rows, the task sheet and the roadmap are filled with the
      person's profile colour (grey for nobody).
- [x] Roadmap project column: drag its right edge to resize (200px to 560px, double-click resets to
      240px), arrows step 16px, Home/End jump to the limits, Enter collapses or opens. A button by
      the **PROJECT** heading collapses it to a strip of project dots. Width and collapsed state are
      saved per user.
- [x] MCP: the server asks for Markdown in descriptions (headings, lists, code blocks) except for
      one-line items; `create_project` and `update_project` take project tags by name; `get_task`
      returns each sub-task's description so a summary never skips them.
- [x] Version 0.11.0.0.

**Deliverable**: A lighter task panel, colourful tags and members, the same dock everywhere and a
resizable roadmap column.

### Phase 6.37: Roadmap lock, search completion filter and comment references (QoL 0.11.1.0, between Phases 6.36 and 7)

- [x] The roadmap always opens **locked**. While locked, dragging a project pans the view; a
      project can't be moved, resized or re-dated. The lock shows in the header's pill and animates
      when toggled.
- [x] Unlocked, dragging a project moves it (with the preview of what shifts); dragging empty
      timeline still scrolls. Re-locking or reloading returns to scroll-on-drag.
- [x] Unscheduled phases are left off the roadmap timeline completely (no bar, row, label or
      placeholder) and stay editable everywhere else. Scheduling one makes it appear.
- [x] Auto phase layout picks Horizontal only at a much wider window; explicit Horizontal and
      Vertical choices are unaffected.
- [x] Markdown indentation in descriptions.
- [x] Search filter for completion: `,` for open (anything not marked complete), `.` for complete
      (done tasks and completed projects).
- [x] Comment composer: mentions and task references are highlighted while editing, as they are
      once posted. Tasks and sub-tasks are referenced with `!` instead of `!!`.
- [x] Task panel **Back** arrow after following a `!` reference: steps back one task per press
      through the whole chain, names the task it returns to, and is cleared by closing the sheet,
      switching page or opening a task any other way.
- [x] Version 0.11.1.0.

**Deliverable**: The roadmap can't be moved by accident, and comment references can be followed
and retraced.

### Phase 6.38: Priorities, markdown controls and smarter dock moves (0.12.0.0, between Phases 6.37 and 7)

- [x] The add-task button sits at the top of each phase, left of the link icon, in a circle, in
      every Kanban view (focus view columns, backlog, My board). The new-task form animates open
      and closed.
- [x] Task priorities (top-level tasks only): Low, Medium, High or none (the default; a nullable
      column in a new migration). A dropdown in the status toggle's style, on its row and anchored
      right, on the card and in the task panel. Nesting a task clears its priority and a promoted
      sub-task starts with none. Low grey, Medium amber, High red.
- [x] Priority filters: a Priority section in the header filters of all three Kanban views, chips
      that can be dragged onto cards like tags, and `$` in search (`$h` for High, also after a kind
      prefix such as `!$h`).
- [x] MCP reads, sets and filters by priority.
- [x] Enabled inputs in the task panel get a lighter zinc surface than the panel.
- [x] Unsaved changes: closing the task sheet or switching task asks Save / Discard / Cancel, and
      closing or reloading the browser warns (`beforeunload`).
- [x] The description toolbar gains headings (H1 to H3), bullet, numbered and checkbox lists,
      inline code, code block, blockquote, link, strikethrough and horizontal rule.
- [x] Dock moves: nearing a MOVE target pops up what the move would remove (such as the reminder
      or the owner). Holding **Shift** on My board, Team board or Roadmap opens a draggable picker
      of their phases (on the Roadmap, a project → phase → task tree, where dropping on a task nests
      the card as its sub-task). On touch, hovering a target for about 600 ms opens it.
- [x] The search box animates to the centre of the header when focused (growing wider) if there's
      room, otherwise it stays anchored right.
- [x] Version 0.12.0.0.

Cards were first sorted High → Low within each column; Phase 6.41 dropped that.

**Deliverable**: Tasks carry a priority you can filter and search on, and the dock shows what a move
costs and lets you pick the phase.

### Phase 6.39: Blocker tasks, multiple project chains and saved filters (0.12.1.0, between Phases 6.38 and 7)

- [x] Cards shrink while dragged in Firefox as they do in Chrome.
- [x] Pasting several lines into a sub-task title creates one sub-task per non-empty line, in order,
      without list markers (`-`, `*`, `1.`, `- [ ]`). A single line pastes as before.
- [x] Multiple project chains: a roadmap project can lead on to several projects and wait on
      several (fan-out and fan-in). The chain handle stays draggable after the first link,
      auto-shift waits for the latest predecessor, cycle and self-link checks stay, and a pinned
      project still can't be chained. Phase chains stay single lines.
- [x] Blocker tasks: one task blocks another, across projects and boards. A Blockers section in the
      task sheet with a search picker, and a chain handle in each card's header using the roadmap's
      chain system (snapping, outlines, amber while open and grey once done, Remove link on hover).
      The blocked task shows a "Blocked" badge until every blocker is done; moving it to In progress
      or Done warns first. Cycles are refused.
- [x] Filters are saved on the server per user and per view (each project's focus view, the
      backlog, My board, the Team board and the roadmap), covering Completion, Tags, Members,
      Priority and the roadmap's filters.
- [x] Sub-tasks drag straight onto the dock. Board targets make the sub-task a top-level task there;
      Pin, Delegate and Archive/Eliminate act on it in place. A sub-task archived alone shows on the
      Archived page as "Sub-task of …" and restores under its parent (or on its own while the parent
      is archived). A sub-task shared with a linked task stays until unlinked. Its menu offers the
      same actions.
- [x] **Shift** (not Alt/Option) turns the dock's Archive slot into Eliminate while dragging:
      Option made drags glitchy on macOS and Ctrl opens the context menu there.
- [x] A **Chains** toggle on the roadmap hides the chains between projects (and their glyphs and
      handles) without changing what they do. It is saved with the roadmap filters and isn't an
      active filter, so Clear filters leaves it.
- [x] The roadmap filter bar stays on one row: project tags and Members fold into their **+n**
      lists.
- [x] Comments render as full Markdown with the description renderer, including inline code and
      fenced blocks; mentions and task references keep working.
- [x] MCP: `set_task_blocker`, blockers in `get_task` and the task lists, new `move_to_backlog`,
      `move_to_my_board` and `move_to_roadmap` (another user's task needs approval), and
      `add_task_comment` says its body is Markdown. The instructions prefer real sub-tasks over
      `- [ ]` checklists for separate pieces of work.
- [x] The `plan-phase` skill adds an **MCP:** item for every new data-changing action, with tests;
      view-only changes are left out.
- [x] Version 0.12.1.0.

**Deliverable**: Tasks can block each other, projects can chain to several others, and each view
remembers its filters on every device.

### Phase 6.41: Task card and roadmap editing UX (0.12.2.0, between Phases 6.39 and 7)

- [x] The new-task button opens a pop-out dialog with the blurred background of other dialogs, in
      both phase layouts; `n` adds a task to the active view or phase.
- [x] Cards are no longer reordered by priority.
- [x] Unlocked roadmap: start and end handles on each project bar change its start or end date.
- [x] The priority flag is anchored right of the status toggles on the card, as in the task panel,
      and shows only its colour. Low is now green.
- [x] Card layout: the owner sits on the right of the status row with the priority flag; tags move
      into the coloured header between the title and controls; the description moves below the
      header where members used to be.
- [x] Sub-tasks move only when dragged by their handle.
- [x] Sub-task titles take a second row for more room.
- [x] Version 0.12.2.0.

**Deliverable**: A tidier card, and roadmap projects resized by their ends.

### Phase 6.42: Phase blockers and chain improvements (0.12.3.0, between Phases 6.41 and 7)

- [x] A task can wait on a phase (migration `029_task_phase_blockers.sql`): blocked until every
      task in the phase is done; an empty phase never blocks. A task can't wait on its own phase or
      loop through the phase's tasks. The Blockers picker finds phases, the badge and "move it
      anyway?" warning count them, and a chain runs from the phase header to the card. API:
      `POST /api/tasks/:id/blockers { phaseId }`, `DELETE /api/tasks/:id/phase-blockers/:phaseId`.
- [x] Dropping a phase's chain handle on a card makes that task wait on the phase. Cards are
      outlined, or dimmed with the reason, while dragging; a phase that can't take the chain dims
      only its header.
- [x] An unscheduled phase can wait on a scheduled one, but can't block any phase. Scheduling a
      waiting phase before its predecessor ends is refused with the earliest start.
- [x] One shared `ChainsToggle` in every view (roadmap, project, My board, Team board, backlog),
      remembered as `hideChains` in each view's saved filters. It sits first in each view's
      right-hand actions pill, and in the "…" menu on narrow canvases.
- [x] Every chain has a 14px hover strip and keeps its break button for 0.7 s after the pointer
      leaves (`useLingeringHover`), with one unlink icon everywhere; a hovered phase chain's button
      grows and turns rose.
- [x] Task, phase and roadmap chains follow right-angle routes (`orthogonalRoute` in
      `phaseChain.ts`) with the break button halfway along; the curve helpers are gone.
- [x] MCP: `set_task_blocker` takes `phaseId` and `get_task` lists `blockedByPhases`.
- [x] Version 0.12.3.0.

**Deliverable**: Tasks can wait on whole phases, and every chain is easy to hide, hover and break.

### Phase 6.43: Unscheduled board, phase scheduling and project links (0.13.0.0, between Phases 6.42 and 7)

- [x] The Team board shows the workspace's unscheduled phases, whole: first the phases with no
      project, then each project's unscheduled phases in roadmap order, in a box named after the
      project that fades out further down. A project's phase follows that project's rules
      (read-only where the viewer can't edit) and leaves once scheduled.
- [x] Cards drag between any columns, across projects too (sub-tasks go along, access checked on
      both sides). Phases reorder within their box (and in the project around its scheduled
      phases) and among the no-project phases.
- [x] Linking: drop a no-project phase into a project's box, or Link to project…, to add it there.
      Unlinking: drag it out of the box or Remove from project; it keeps its tasks and drops its
      phase links. Both are the project owner's or an admin's call, and undoable.
- [x] New phases can be added with no project or straight to a project; a Projects filter section
      (No project plus each project).
- [x] Deleting a phase, in every view, moves its tasks to another phase of the project by default;
      "Archive its tasks instead" archives them (ticked and locked when there's no other phase).
      One undoable step. Project columns on the board can be deleted too.
- [x] The Schedule dialog can remove a phase's schedule; phases waiting on it stop waiting.
- [x] Projects may have no phases (My board keeps one column).
- [x] Blocker chains route around cards, phases and project boxes, beneath chain controls.
- [x] Renamed: Team board to **Unscheduled** (`/unscheduled`, `/team-board` redirects) and Shared
      Backlog to **Backlog**; Unscheduled comes before Backlog in the sidebar.
- [x] MCP: `get_team_board` names each column's project; new `move_on_team_board`,
      `link_team_board_phase` and `unlink_team_board_phase`.
- [x] Version 0.13.0.0.

Phase 6.49 put the Team Board name back.

**Deliverable**: Every unscheduled phase in the workspace on one board, where phases join and leave
projects by dragging.

### Phase 6.44: Horizontal phase layout that wraps (0.14.0.0, between Phases 6.43 and 7)

- [x] Horizontal view packs phases side by side and wraps them like text. Each is as wide as its
      cards (at least about one card, up to the full line; past that its cards scroll sideways) and
      only as tall as its content. Phase drag-and-drop goes by left/right with a vertical marker;
      the menu says Move left / Move right in both layouts. Chains run straight across a line, and
      through the gaps and left margin between lines, never across cards.
- [x] Scheduled phases are numbered in order (1/3, 2/3, 3/3) in both views; unscheduled phases
      aren't; My board's columns keep their numbers.
- [x] A dashed arrow runs from the last phase on a line to the first on the next, left out where a
      chain already joins them, never into an unscheduled phase, faded while dragging a phase.
- [x] On the Team board, project boxes are only as wide as their phases, so boxes and loose phases
      pack and wrap too.
- [x] An empty phase stretches to the tallest phase on its line, at least one card tall.
- [x] A fading divider sits wherever the order passes between scheduled and unscheduled phases:
      vertical on a line, horizontal between lines when the unscheduled phase really starts a new
      one. Unscheduled phases continue on the line above when there's room.
- [x] Version 0.14.0.0.

**Deliverable**: Horizontal view fills the width with numbered, wrapping phases.

### Phase 6.46: Pinned task fly-in (0.14.1.0, between Phases 6.44 and 7)

- [x] A click on a Pinned task (sidebar or the collapsed rail's pop-up) slides its task panel in
      from the sidebar's edge over the dimmed content; the page, its scroll and the URL stay, and a
      reload closes it. Clicking another Pinned item shows that task instead.
- [x] It closes on a click outside, Esc or the close button, returning focus to the Pinned item,
      and when leaving the page or switching workspace.
- [x] The full task panel with every action of the task's own board; the unsaved-changes prompt
      covers closes that don't change the URL.
- [x] A ↗ **Go to task** button opens the task on its own board; Cmd-click or middle-click still
      opens a new tab.
- [x] Resizable by its right edge (width remembered apart from the right-hand panel), full screen
      below 900px. Its shadow falls right only, and the docked panel gets a matching shadow.
- [x] Fixes: the slide was cut off half way (now clipped to the content area); a Pinned click from
      the collapsed rail closed the project view (clicks on removed elements no longer count as
      outside).
- [x] Tasks in other workspaces still switch workspace first.
- [x] Version 0.14.1.0.
- [x] Tests: `TaskSheetFlyout` (closing, unsaved edits, Go to task) and the Pinned link.

**Deliverable**: A pinned task opens over whatever page you're on.

### Phase 6.47: Jump to a task by id (0.14.2.0, between Phases 6.46 and 7)

- [x] A search for `#` and digits looks that task up (sub-tasks too, visible ones only, archived
      ones not) and puts it first, above the text matches.
- [x] It is highlighted at once, and Enter opens it like a clicked result, switching workspace if
      needed; Enter pressed before the results arrive waits for them.
- [x] MCP: `search` returns the task for a `#<id>` query as `taskById`.
- [x] Search scope shortcuts moved from Alt+0–4 to Ctrl+0–4: on a Mac UK keyboard `#` is
      Option+3, which the box took as the Backlog scope.
- [x] Version 0.14.2.0.

**Deliverable**: Typing `#116` and Enter opens task 116.

### Phase 6.48: Stability, performance and reliability (0.14.5.0, between Phases 6.47 and 7)

- [x] Playwright E2E suite against the Docker image: sign-in and invitations, switching
      workspaces, projects and phases on the roadmap, tasks and sub-tasks on the canvas, the
      backlog, My board and the Team board, tag and member chips dragged onto tasks, comments and
      mentions, and a second tab receiving live updates.
- [x] Performance audit: Lighthouse on the roadmap and a large canvas, and an auto-shift benchmark
      with 100+ chained projects (working weekends, unscheduled phases, under the move lock).
      Auto-shift writes are batched (archived phases refused), responses are compressed and hashed
      assets cached.
- [x] Accessibility audit with an axe suite over every go-to page, dialogs and portalled popovers,
      and the keyboard fallbacks for drag and drop; its findings fixed.
- [x] Backup/restore drill: app-made database and attachment backups restored into a fresh Compose
      stack by the README's steps (corrected), with a per-run password.
- [x] Compose runs the whole stack: the app (published on 8080, waiting for a healthy Postgres) and
      Postgres on a named volume; `docker-compose.prod.yml` adds limits, log rotation, a required
      password and secret, and keeps Postgres off the host. `TRUST_PROXY`, `TZ` and
      `WORKSPACE_TIMEZONE` are passed to the app.
- [x] Tests: the app stops with a clear message when `SESSION_SECRET` is missing or short, and the
      prod override publishes no Postgres port.
- [x] Header chips stay on one row and overflow; filters and buttons never split into rows.
- [x] Whole phases can be archived, keeping the state of their tasks and sub-tasks.
- [x] Tasks are renamed in place from the right-click menu, as phases are.
- [x] The task panel lies over the board instead of beside it.
- [x] REST API docs and a user guide; the README reviewed for accuracy.
- [x] Version 0.14.5.0.

**Deliverable**: A tested, audited, documented stack that `docker compose up` runs.

### Phase 6.49: Release candidate (0.15.0.0, between Phases 6.48 and 7)

- [x] Decided which features to discard.
- [x] Database: unused fields and tables removed (`workspace_members.added_at` dropped).
- [x] Every feature checked for MCP support.
- [x] Role scopes reviewed and tightened: viewers only read (comments need editor); creating a
      project is for workspace admins and the Global Admin; deleting archived items for good is for
      workspace admins and the Global Admin (My board's owner keeps it for their own); a workspace
      admin can add only active members of workspaces they administer; adding, removing or undoing
      a phase dependency needs reschedule rights; workspace admins are admins on the backlog.
- [x] Unscheduled is the **Team Board** again (`/team-board`, `/unscheduled` redirects) and My
      board is the **Personal Board**. Go-to keys: `g t` Team Board, `g p` Personal Board, `g m`
      Team page. A migration renames each workspace's hidden board project.
- [x] Horizontal and Auto phase layouts leave experimental features. The Profile page keeps the
      Experimental features switch, disabled while there are none.
- [x] A **Share** button, first in the task panel header's group, copies a link that opens the task
      on its own board.
- [x] Version 0.15.0.0.

**Deliverable**: A release candidate with reviewed permissions and its final names.
