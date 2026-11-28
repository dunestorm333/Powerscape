/** Task-level subscriber overrides and project-to-project links between the built projects. */
import type { SubscriberRole } from "@powerscape/shared";
import { addDependency } from "../../../src/services/moveService.js";
import { setTaskSubscriber } from "../../../src/services/subscriberService.js";
import type { SeedContext } from "../context.js";
import type { PersonKey } from "../data/people.js";
import type { BuiltProject } from "./projects.js";

export async function seedProjectLinks({ sql, admin, person }: SeedContext, built: Map<string, BuiltProject>): Promise<void> {
  const projectId = (key: string) => built.get(key)!.id;
  const taskId = (project: string, title: string) => {
    const id = built.get(project)!.taskIds.get(title);
    if (id === undefined) throw new Error(`No task "${title}" in ${project}`);
    return id;
  };

  // ---- Subscriber overrides on individual tasks ----
  // Project subscribers hear about a project; a task can add one at a different role or exclude one.

  const subscribe = (project: string, title: string, key: PersonKey, role: SubscriberRole) =>
    setTaskSubscriber(sql, admin, taskId(project, title), { userId: person(key).id, isExcluded: false, role });

  await subscribe("apollo", "High-fidelity designs", "carol", "approver");
  await subscribe("apollo", "Launch checklist", "erin", "approver");
  await subscribe("apollo", "Launch checklist", "frank", "cc");
  await setTaskSubscriber(sql, admin, taskId("apollo", "SEO metadata and redirects"), {
    userId: person("frank").id,
    isExcluded: true,
  });
  await subscribe("beacon", "Beta distribution pipeline", "ada", "approver");
  await subscribe("beacon", "Beta readout", "bob", "reviewer");
  await subscribe("helios", "Architecture decision record", "ada", "approver");
  await subscribe("orbit", "Accessibility baseline", "dave", "reviewer");

  // ---- Project-level links ----
  // Chained one per project, and all already satisfied, so the seed's dates stay where they are.

  await addDependency(sql, admin, projectId("apollo"), { predecessorId: projectId("orbit"), type: "SS", lagDays: 0 });
  await addDependency(sql, admin, projectId("beacon"), { predecessorId: projectId("apollo"), type: "FF", lagDays: 0 });
  await addDependency(sql, admin, projectId("helios"), { predecessorId: projectId("intranet"), type: "FS", lagDays: 5 });
}
