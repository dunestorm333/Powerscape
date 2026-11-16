---
name: plan-phase
description: Add criteria to the development phases in docs/PROJECT_PLAN.md §9, or insert an intermediate phase between two phases (like Phase 3.5). Use when the user wants to add, extend or re-scope planned work ("add this to phase 4", "add a phase between 3 and 4") without building it yet.
---

# Plan phase edits

Edits the **Development Phases** section (§9) of `docs/PROJECT_PLAN.md`. This changes the plan
only: do not touch application code, and do not commit unless the user asks.

## 1. Work out what is being asked

- **Add criteria to an existing phase**: the user names a phase ("add X to phase 4") or the work
  clearly belongs to one. Only add to a phase that still has unticked items. If every item in the
  named phase is ticked, or the phase is listed under "Completed phases", the phase is finished:
  say so and offer an intermediate phase instead. Never add criteria to
  `docs/PROJECT_PLAN_ARCHIVE.md`.
- **Create an intermediate phase**: the user asks for a phase "between" two phases, or the work
  doesn't fit any future phase. Use the next free decimal after the earlier phase (3.5, then 3.6
  if 3.5 exists; numbers in the "Completed phases" list are taken), and place it directly after
  that phase. When the earlier phase is a completed one, place the new phase after the "Completed
  phases" list, before the next live phase.
- If it is unclear which of the two applies, or which phase, pick the sensible default and say what
  you chose. Ask only if the choice would change the plan materially.

Read §9 first (`grep -n "^### " docs/PROJECT_PLAN.md`, then only the §9 lines) so the new text
matches what is there. §9 holds the phases still to build plus a "Completed phases" list of one
line per finished phase; their full text is in `docs/PROJECT_PLAN_ARCHIVE.md`. Don't read the
archive in full: open a single phase there (`grep -n "^### Phase" docs/PROJECT_PLAN_ARCHIVE.md`,
then that line range) only when the new work builds on it or you need an example of the format.

When every item of a live phase is ticked, move the phase's whole text to the end of the archive
and add its line to the "Completed phases" list.

## 2. Write criteria the way §9 does

Each criterion is one checklist item, `- [ ] ...`, wrapped at about 100 columns with continuation
lines indented to align under the text. A good criterion:

- Starts with a short label, then a colon when it needs detail (`Move lock: a toggle in ...`).
- Says what the user sees or what the system does, including edge cases and the boundary of the
  change ("only guards roadmap moves, not edits in the focus view").
- Uses the plan's current terms. Check for renames in progress (e.g. "Stakeholders" becoming
  "Subscribers" in Phase 3.5) and use the term the plan is moving to.
- States defaults and decisions you made on the user's behalf, so they can correct them.

Mark new items `[ ]`. Only tick an item that the code already does.

Each phase also has:

- A **Tests** item listing the behaviours to cover, extended for every behaviour a new criterion
  adds. Tests are written alongside features, not saved for the end.
- A **Deliverable** line (`**Deliverable**: ...`) summarising what is usable at the end. Revise it
  if the new criteria change what the phase delivers.

## 3. Intermediate phase format

```markdown
### Phase 3.5: Short title (short, between Phases 3 and 4)

One or two sentences on why the phase exists and what it covers.

- [ ] First criterion
- [ ] Tests: ...

**Deliverable**: ...
```

- Keep the title a name for the work, not a sentence. Update it when items are added that the
  title no longer covers, and keep the intro and Deliverable consistent with it.
- Don't renumber existing phases or change their headings. Cross-references such as "Phase 6" in
  other sections must keep pointing at the same phase.
- Give a week range only if the phase is large enough to move the schedule. If it is, update the
  timeline sentence at the top of §9 and record the change in §14.

## 4. Keep the rest of the plan consistent

- If a criterion introduces behaviour that the feature sections describe (§2 features, §4 data
  model, §5 UI, §6.1 endpoints), tell the user which sections would need updating. Edit them only
  if the user asks.
- If the user makes or you assume a product decision, add a dated entry at the top of **§14
  Decisions** (newest first, `- **YYYY-MM-DD — Headline.** Explanation.`). Use today's date.
- If a criterion resolves or conflicts with something in **§13 Open Questions**, mention it.
- Update the `*Last updated: ...*` line at the bottom to today's date.
- If the README's "Still to come" paragraph lists the affected work, flag it; update it only when
  the work is actually built.

## 5. Check and report

- Re-read the edited section and confirm the Markdown structure is intact (headings, checklist
  markers, blank lines, Deliverable line).
- `git diff --stat` should show only `docs/PROJECT_PLAN.md` (plus the archive when a finished
  phase was moved, and the README if asked).
- Reply briefly: which phase was changed or created, the criteria added, any default you chose that
  the user may want to change, and that the change is uncommitted. Offer to commit.
