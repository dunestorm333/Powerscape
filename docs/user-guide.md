# Powerscape user guide

Powerscape plans work on a timeline. **Projects** sit on a roadmap and can depend on each other;
inside each project the work is split into dated **phases**, and each phase holds **tasks**, which
can have **sub-tasks**. Besides the roadmap, every person has a private **My board**, and every
workspace has a shared **Backlog** and an **Unscheduled** board for work that has no date yet.

This guide is for people using Powerscape. Installing and running it is covered in the
[README](../README.md); the REST API is described in [api.md](api.md).

- [Getting started](#getting-started)
- [Finding your way around](#finding-your-way-around)
- [Home](#home)
- [The roadmap](#the-roadmap)
- [Projects](#projects)
- [Phases](#phases)
- [Tasks and sub-tasks](#tasks-and-sub-tasks)
- [Boards: My board, Backlog and Unscheduled](#boards-my-board-backlog-and-unscheduled)
- [Filters, tags and members](#filters-tags-and-members)
- [Search](#search)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Comments and mentions](#comments-and-mentions)
- [Notifications and subscribers](#notifications-and-subscribers)
- [Pinned tasks](#pinned-tasks)
- [Archiving, restoring and deleting](#archiving-restoring-and-deleting)
- [Undo and activity](#undo-and-activity)
- [Workspaces](#workspaces)
- [Your profile](#your-profile)
- [Settings](#settings)
- [AI assistants (MCP) and API keys](#ai-assistants-mcp-and-api-keys)

## Getting started

Powerscape is invite-only. You get an email with a sign-up link (or an admin sends you the link
directly). Open it, choose your display name and a password of at least 12 characters, and you
are signed in to the workspaces and projects the invitation grants. Links last 7 days.

If you forget your password, use **Forgot password?** on the sign-in page; it only appears when
the server sends email. Otherwise ask the Global Admin, who can make you a reset link.

You can edit everything on a computer or tablet. On a phone (narrower than 640 pixels) the
timeline and task views are read-only.

## Finding your way around

The **sidebar** lists the pages: **Home** (with *Experimental features* on), **Roadmap**, **Team Board**, **Backlog**, **Team**,
**Archived**, **Settings** and **Personal Board**, and below them your **Pinned** tasks. It can be
collapsed. The roadmap is still where Powerscape opens.

The **header** holds, from the left: the workspace badge (click it to switch workspace), the
breadcrumb of where you are, the search box, the notification bell, the theme button and your
avatar, which opens your **Profile**. Anything other than the production instance shows its
environment (for example *staging*) in red under the app name.

The **Team** page shows each person's open, done and overdue task counts and their open tasks
per project.

## Home

**Home** is experimental: turn on *Experimental features* in your profile to see it in the
sidebar and reach it with `g` then `d`. It sums up your day in the current workspace. The **Mine / Workspace** toggle
at the top switches between your own work and everyone's; Home remembers your choice in this
browser. **Refresh** reloads it, though it also updates by itself as tasks, phases, projects and
notifications change.

- **Tiles**: open tasks (with how many are overdue or due today), phases at risk (behind or
  overdue), blocked tasks (waiting on a task or on a phase) and your unread notifications.
- **Needs you**: tasks that are overdue, due today, high priority or in review, in that order,
  with pinned tasks first in each group. Each row shows the task's status, priority, reminder,
  project and phase, what it waits on, a lock when its phase waits on an earlier one, and its
  tags. Click a task to open it in a panel over Home; **Show all** lists the rest.
- **What moved**: delays (with the projects they pushed along, listed under them), unblocked and
  overdue phases and schedule conflicts from the last 7 days.
- **Portfolio health**: each active project's progress, whether it is behind or overdue, its
  current phase and its planned end. **Upcoming** lists phases and projects starting or ending in
  the next 10 working days. Click either to open the project on the roadmap.
- **Team load** (workspace admins only): open tasks per person against the team's average, with a
  link to the Team page.

## The roadmap

The roadmap is a timeline of the current workspace's projects. Each bar runs from the project's
start to its predicted end and fills with its progress (the share of its tasks that are done).

- **Zoom**: Week, Month, Quarter or Half-year. **Today** scrolls back to today.
- **Phases**: expand a project's row to see its phases as bars under it.
- **Moving projects**: the roadmap opens with the **move lock** on, so dragging scrolls the
  timeline. Unlock it to drag a bar to another date or drag its ends to resize it. A live preview
  shows which other projects will shift; nothing moves until you confirm. Only a project's owner
  and admins can change its dates.
- **Dependencies** between projects are drawn as chains. Drag from one project to another to link
  them, then choose the type (finish→start, start→start or finish→finish) and a lag (positive) or
  lead (negative) in working days. Cycles are refused. **Hide chains** in the actions menu hides
  the lines.
- **Auto-shift**: when a project moves later, the projects that depend on it are pushed later
  just as far as their links require, counting working days. Pinned and completed projects are
  never moved, and a project is never pulled earlier. You are asked before others' projects move.
- **Filters**: the bar above the timeline filters by **Project tags** and **Members**; drag a tag
  chip onto a project to tag it, or a member chip to add them to it.
- **New project**: from the actions menu, or press `n` on the roadmap.

## Projects

Click a project to open its **focus view** over the roadmap: its phases and tasks on a canvas,
with the project's details beside them.

A project has a name, a description, an **owner**, **members**, a **status** (Planning, Active,
Completed or Archived), **project tags** (the first, primary tag gives the project its colour),
and can be **pinned** in place so auto-shift never moves it. The details also hold the
dependencies (what it depends on and what it blocks), the subscribers and the activity log.

**Members and roles.** Each member is a **Viewer** (reads everything, comments too, but can't post), an **Editor** (changes
tasks and phases, and comments) or an **Admin** (also members, subscribers, dates, phase
dependencies and archiving). Only workspace admins and the Global Admin create projects. The owner is an admin.
Workspace admins and the Global Admin are admins on every project in the workspace. To add
someone, pick them from the Members card, or type an email address: someone new is invited to the
workspace and the project in one go (only workspace admins can invite).

**Schedule.** The **Schedule…** action opens a calendar for setting the project's dates and all its
phases' dates in one place.

## Phases

Phases are the columns of a project's canvas. Each has its own dates and a progress bar that rolls
up into the project's. A new phase starts **unscheduled** (no dates) until an owner or admin gives
it dates, in the **Schedule…** dialog or the phase menu's **Schedule…**. A date ruler across the
top of the canvas shows each phase under its dates.

- **Dependencies**: a phase can wait on other phases of the project. It stays **locked**, and its
  tasks can't leave To do, until the whole chain before it is done. When a phase's end date
  moves later, the phases after it are pushed later after you confirm.
- **Badges**: a phase is **Behind** when less of it is done than the share of its dates already
  past, and **Overdue** when its end date has passed with tasks still open. The project owner is
  notified when a phase becomes overdue.
- **Phase menu**: Rename, Schedule…, Archive phase… and Delete phase… (which asks whether to move
  its tasks to another phase or archive them). Drag a phase's header to reorder phases.
- **Layouts**: the canvas shows phases side by side as columns (**Vertical**). With
  *Experimental features* turned on in your profile, the canvas toolbar also offers
  **Horizontal** (phases as rows, their cards running left to right and wrapping onto more lines)
  and **Auto** (Horizontal in a very wide window, Vertical otherwise).

## Tasks and sub-tasks

A task has a **title**, a **description** (rich text: headings, lists, code, links and pasted
images in PNG, JPEG, GIF or WebP up to 10 MB), an **owner**, a **status** (To do, In progress,
Review, Done), an optional **priority** (Low, Medium or High), **tags** and an optional
**reminder** (a date and time). A reminder drives the **Due today** and **Overdue** markers and
the due notifications. Each task has an id, shown in its panel (useful for `#<id>` in search).

**Creating.** Use the **+** in a phase's header, or press `n` on a board to add a task to the
column under the mouse (or the first one).

**The task panel.** Click a card to open its panel over the canvas. It has every field, the
sub-tasks, the blockers, the subscribers, the comments and the activity log. `Ctrl+Enter`
(`Cmd+Enter` on a Mac) saves; `Esc` closes. Drag its edge to resize it.

**Renaming in place.** Right-click a card and choose **Rename** to edit its title on the card
itself.

**The card menu** (right-click, or the card's menu button) offers Open…, Rename, Comment…, Pin for
you (or Unpin), Move up/down, moving it to another phase, Duplicate, Make sub-task of…, Link sub-tasks… (or Unlink),
Delegate…, Move to backlog…, Move to my board…, Move to roadmap…, Move to Unscheduled, Archive
task and Eliminate task…. What appears depends on the board and your role.

**Drag and drop.** Drag cards within a phase or to another phase. While you drag, the **action
dock** at the bottom offers targets: **Pin** (take the task over and pin it for you), **Backlog**,
**Delegate** (hand it to someone else), **My board**, **Unscheduled**, **Roadmap** (pick a project
and phase), **Archive**, and with `Shift` held, **Eliminate** (delete it, with an Undo).

**Sub-tasks.** Add them in the panel, or paste a list or Markdown checklist into the sub-task
input to create one per line (ticked items arrive Done). Sub-tasks are To do or Done, can be
reordered, dragged into another task, turned into a task (**Make this a task**), and show as
progress on the card. A task can't be marked Done while one of its sub-tasks is open.

**Linked tasks.** **Link sub-tasks…** makes tasks share one sub-task list: adding, renaming,
reordering or deleting a sub-task on one does it on all of them, while each task ticks its own.
The task you link from becomes the link's root, and the root can be linked to as many tasks as you
like (link a new task to the root to add it). A task linked to a root can't be linked to anything
else. Unlinking a task gives it its own copy of the list; unlinking the root ends the link for
every task, each keeping its own copy. **Make this a task** on a shared sub-task (or dragging it
out between cards) turns the copy you picked into a task of its own and removes the sub-task from
every linked task's list.

**Blockers.** A task can wait on other tasks or on a whole phase, on any board or project you can
see. It reads as blocked until each task it waits on is done, or every task in the phase is.
Add them in the panel's Blockers section, or drag a card's chain handle onto another card. The
panel also lists the tasks waiting on this one.

## Boards: My board, Backlog and Unscheduled

- **My board** (`/board`) is your own private board, laid out like a project with columns you add
  yourself, and the same in every workspace. Move tasks to it and back to the roadmap (moves are
  undoable). Tasks moved onto it become yours, and its tags are your personal tags.
- **Backlog** (`/backlog`) is the workspace's shared grid of tasks with no phase or date yet, in an
  order you can drag. Backlog tasks have no reminder.
- **Unscheduled** (`/unscheduled`) shows every unscheduled phase of the workspace on one canvas:
  first the board's own columns, which every member can edit, then each project's phases that have
  no dates yet, labelled with their project. A project's phase leaves the board once it is
  scheduled. From a column's menu, **Link to project…** makes one of the board's own columns the
  last phase of a project, and **Remove from** *project* takes a project's unscheduled phase back
  (both for the project's owner or admins). A **Projects** filter narrows the board to some
  projects' phases.

Tasks move between all of these with the card menu or the action dock. A sub-task moved on its own
becomes a task of its own on the other board.

## Filters, tags and members

Every board has a filter bar on one row: **Completion** (All, Open or Done), **Priority**, **Tags**
and **Members** (and **Projects** on Unscheduled). Chips combine: any of the chosen tags, any of
the chosen members, and so on. Chips that don't fit sit behind a small arrow. Each board remembers
its filters for you.

The chips also work as tools: drag a **tag** chip onto a task to tag it, a **member** chip onto a
task to assign it, or a **priority** chip onto a task to set its priority. Editors can create a tag from the **+** beside the tags, and project admins
can add a member from the **+** beside the members.

Task tags belong to the workspace (My board has your own personal tags). Project tags are a
separate list used on the roadmap. Manage both under **Settings > Tags**.

## Search

The search box in the header searches tasks, projects, phases, tags and members. Open it with
`Ctrl+F` (starts in the current view's scope) or `/` (starts in All). Use the arrow keys and
`Enter` to open a result; `Esc` closes.

**Scopes** limit where it looks. Click one, or press `Ctrl` and a digit while the box is focused:

| Keys | Scope |
| --- | --- |
| `Ctrl+0` | All |
| `Ctrl+1` | Roadmap |
| `Ctrl+2` | My board |
| `Ctrl+3` | Backlog |
| `Ctrl+4` | Unscheduled |

**Prefixes** typed at the start of the box:

| Type | Does |
| --- | --- |
| `@name` | Members only; pick one (or press `Tab`) to filter the results by that person |
| `&name` | Tags only; pick one to filter by it |
| `%name` | Projects only |
| `!text` | Tasks only |
| `,` | Only open results (typing it again removes the filter) |
| `.` | Only complete results |
| `$h`, `$m`, `$l` | Only High, Medium or Low priority tasks |
| `#116` | Jump to task 116: `Enter` opens it, in whichever of your workspaces it is |

Filters show as chips under the box and combine. Picking a member, tag, project or phase adds it as
a chip and keeps the search open. `` ` `` (backtick) removes the filter added last, even while you
type; `Backspace` in an empty box does too. The prefixes combine with the filters, for example
`!.$h` lists complete High-priority tasks. Search filters never change what a board shows.

## Keyboard shortcuts

Press `?` anywhere for this list. Shortcuts don't fire while you type in a field.

| Keys | Does |
| --- | --- |
| `Ctrl+F` | Search, in the current view's scope |
| `/` | Search, in All |
| `Ctrl+0` … `Ctrl+4` | In the search box: switch scope |
| `n` | On a board: new task in the column under the mouse. Elsewhere: new project |
| `g` then `d` | Go to Home (with *Experimental features* on) |
| `g` then `r` | Go to Roadmap |
| `g` then `p` | Go to Personal Board |
| `g` then `t` | Go to Team Board |
| `g` then `l` | Go to Backlog |
| `g` then `m` | Go to Team |
| `g` then `a` | Go to Archived |
| `g` then `s` | Go to Settings |
| `?` | Shortcuts help |
| `Esc` | Close (a dialog, the search, the task panel, the profile page) |
| `Ctrl+Enter` / `Cmd+Enter` | In the task panel: save. In a comment: post |

After `g` a hint shows the destinations for five seconds; `Esc` cancels it.

## Comments and mentions

Every task has a comment thread at the bottom of its panel. A task's thread also shows the comments
written on its sub-tasks, each saying where it was written. Comments are Markdown.

- Type `@` to **mention** someone who can see the task; they get a notification.
- Type `!` to **reference** another task of the same project; it shows as a chip with the task's
  current title and opens it.
- `Ctrl+Enter` (`Cmd+Enter`) posts; `Esc` clears the box.
- You can edit and delete your own comments; project admins can delete anyone's.
- A dot on a card marks comments you haven't read; opening the thread marks them read.

## Notifications and subscribers

The **bell** in the header shows your unread count; choose a notification to open what it is
about. You are notified when:

- a task is assigned to you, or you are subscribed to one;
- someone mentions you in a comment;
- a task of yours (or one you follow) is almost due, reaches its reminder, or is overdue;
- a phase you manage becomes overdue;
- a project you follow starts, completes or is delayed, a phase is unblocked, or a schedule
  conflicts;
- you are added to a workspace.

**Subscribers.** A project's admins add subscribers to it as Reviewer, Approver, Notify or CC.
They hear about the project's tasks; on a single task, editors can add someone else or exclude an
inherited subscriber.

**Your preferences.** On your Profile, each kind of notification has its own **In-app** switch
(the bell, and the browser's own notification) and **Email** switch, and the due-soon and overdue
timings can be changed. There is also a master switch for all notification emails. Your choices
override the defaults the Global Admin sets.

## Pinned tasks

Pin a task with **Pin for you** on its card menu, or drop it on **Pin** in the action dock: you
take it over (it becomes yours) and it appears under **Pinned** in the sidebar. A completed task
can't be pinned. Click a pinned task to open it in a panel that slides in over the current page,
so you can read and edit it without leaving where you are; **Go to task** takes you to it on its
own board. **Unpin** on the card menu takes it off the list.

## Archiving, restoring and deleting

Nothing is lost by archiving: archived items move to the **Archived** page, where they can be
restored.

- **Tasks**: **Archive task** on the card menu or the dock archives a task with its sub-tasks (or
  one sub-task on its own).
- **Phases**: **Archive phase…** on the phase menu archives the phase with every task in it. The
  other phases close the gap, phases and tasks that waited on it stop waiting, and its dates are
  kept. Restoring puts it back in its place with exactly the tasks archived along with it.
- **Projects**: the **Archive** button in a project's details (project admins). It leaves the
  roadmap.

On the Archived page, **Restore** is for anyone who can edit the item (a project's admins for a
project). **Delete permanently** cannot be undone and is for workspace admins and the Global Admin
(on My board, for its owner). A task that was archived together with its phase comes back only with the
phase, and is deleted with it.

**Eliminate** (card menu, or `Shift` on the dock) deletes a task straight away instead of
archiving it; an **Undo** appears for a moment.

## Undo and activity

Most changes (moves, dependency changes, phase and task edits, archiving) show an **Undo** in a
toast. Comments, images and permanent deletions can't be undone.

The **activity log** at the bottom of a task's panel, and in a project's details, says who changed
what and when, marks undone changes, and marks changes made by an AI assistant with an **MCP**
badge naming the key.

## Workspaces

A workspace is a separate set of projects, tags, backlog and Unscheduled board with its own
members. Click the workspace badge at the start of the header to switch between yours; the choice
is remembered. My board is the same in every workspace. The Global Admin can create workspaces
(**New workspace…**), and the Global Admin and a workspace's admins can manage its members
(**Manage members…**) and invite people. Search's `#<id>` finds a task in any of your workspaces
and switches there.

## Your profile

Open your Profile from your avatar in the header. It holds your **name**, your **profile
colour**, your **email address** (a change is confirmed by a link sent to the new address, when the
server sends email), **Change password**, your **notification preferences**, **Experimental
features** (which turn on [Home](#home)) and your **API keys**. The light, dark or device **theme** is the button in the header.
`Esc` or the close button goes back.

## Settings

Which tabs you see depends on your role:

- **Tags** (everyone): the workspace's task tags, your personal My board tags and the workspace's
  project tags.
- **Workspace** (workspace admins and the Global Admin): the current workspace's working calendar
  (whether weekends are working days), its time zone and the Unscheduled board's colour.
- **Global** (the Global Admin): your account, the workspaces, email (with **Send test email**),
  the notification defaults for everyone, **Backups** (the schedule, the kept backups, the last
  result and **Back up now**), invitations, and the people: deactivating, deleting, revoking
  someone's API keys, sending a password reset, and handing the Global Admin role to someone else.

## AI assistants (MCP) and API keys

An AI assistant that speaks [MCP](https://modelcontextprotocol.io) can read and change Powerscape
as you. Create a **personal API key** under **API keys** on your Profile: give it a name, an expiry
(30, 90 or 365 days, or never) and choose whether it is **read-only**. The key (`psk_…`) is shown
once, with a configuration to paste into your assistant; it points at `<server address>/mcp`.

- The assistant sees and changes only what you can, and everything it does is recorded as you,
  with an MCP badge in the activity logs.
- Changes to **other people's** tasks are never made straight away: the assistant has to show you
  a summary and get your approval first.
- Moves that shift other projects or phases are previewed before they are applied.
- Nothing is ever deleted through MCP; tasks, phases and projects are archived and can be restored.
- Revoke a key on your Profile when you no longer need it. The Global Admin can revoke all of
  someone's keys.

The tools the assistant gets are listed in the README's [MCP server](../README.md#mcp-server)
section.
