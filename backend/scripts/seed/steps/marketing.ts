/** A small second workspace, "Marketing": its own tags, one project and a short backlog, all made by Carol. */
import { createBacklogTask } from "../../../src/services/backlogService.js";
import { schedulePhases } from "../../../src/services/phaseDependencyService.js";
import { createPhase } from "../../../src/services/phaseService.js";
import { addMember, createProject } from "../../../src/services/projectService.js";
import { createProjectTag, setProjectTags } from "../../../src/services/projectTagService.js";
import { createTag, setTaskTags } from "../../../src/services/tagService.js";
import { createTask } from "../../../src/services/taskService.js";
import type { SeedContext } from "../context.js";

export async function seedMarketing({ sql, person, day, defaultWorkspace, marketing }: SeedContext): Promise<void> {
  const carol = person("carol");
  await sql`UPDATE users SET current_workspace_id = ${marketing} WHERE id = ${carol.id}`;
  const brand = await createProjectTag(sql, carol.row, marketing, { name: "Brand", color: "#ec4899" });
  const campaign = await createTag(sql, carol.row, marketing, { name: "campaign", color: "#f59e0b" });
  const social = await createTag(sql, carol.row, marketing, { name: "social", color: "#3b82f6" });
  const launch = await createProject(sql, carol.row, {
    name: "Spring campaign",
    description: "The spring product campaign across email, social and the blog.",
    status: "active",
    startDate: day(-10),
    predictedEndDate: day(30),
  });
  await setProjectTags(sql, carol.row, launch.id, { tagIds: [brand.id] });
  await addMember(sql, carol.row, launch.id, person("grace").id, "editor");
  const plan = await createPhase(sql, carol.row, launch.id, { name: "Plan" });
  const run = await createPhase(sql, carol.row, launch.id, { name: "Run" });
  await schedulePhases(sql, carol.row, launch.id, {
    phases: [
      { id: plan.id, startDate: day(-10), endDate: day(5) },
      { id: run.id, startDate: day(6), endDate: day(30) },
    ],
  });
  for (const [phase, title, owner, tag] of [
    [plan, "Draft the campaign brief", "carol", campaign],
    [plan, "Pick the hero images", "grace", campaign],
    [run, "Schedule the social posts", "grace", social],
    [run, "Write the launch email", "carol", campaign],
  ] as const) {
    const task = await createTask(sql, carol.row, launch.id, { phaseId: phase.id, title, ownerId: person(owner).id });
    await setTaskTags(sql, carol.row, task.task.id, { tagIds: [tag.id] });
  }
  for (const title of ["Refresh the press kit", "Audit the newsletter list", "Plan the summer webinar"]) {
    const created = await createBacklogTask(sql, carol.row, marketing, { title });
    await setTaskTags(sql, carol.row, created.id, { tagIds: [social.id] });
  }
  await sql`UPDATE users SET current_workspace_id = ${defaultWorkspace} WHERE id = ${carol.id}`;
}
