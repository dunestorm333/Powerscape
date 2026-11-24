/*
 * Chaining projects on the roadmap: dropping a chain on a project makes it depend on the
 * one the chain started from (finish → start). A project can lead on to several projects and wait
 * on several; links never form a loop, and the same two projects are linked once.
 */
import { wouldCreateCycle, type DependencyDTO, type ProjectListItemDTO } from "@powerscape/shared";

type ProjectLike = Pick<ProjectListItemDTO, "id" | "name" | "myRole" | "status" | "isPinned">;
type Link = Pick<DependencyDTO, "sourceProjectId" | "targetProjectId">;

/** Linking and unlinking need edit rights on both projects, and neither can be archived. */
export const canLinkProject = (p: Pick<ProjectListItemDTO, "myRole" | "status">) =>
  p.myRole !== "viewer" && p.status !== "archived";

/** A pinned project's dates never move, so it can't be chained to another project. */
export const canChainProject = (p: Pick<ProjectListItemDTO, "myRole" | "status" | "isPinned">) =>
  canLinkProject(p) && !p.isPinned;

/** Whether `targetId` already waits on `sourceId` directly. */
export function isLinked(sourceId: number, targetId: number, dependencies: readonly Link[]): boolean {
  return dependencies.some((d) => d.sourceProjectId === sourceId && d.targetProjectId === targetId);
}

/** How many projects `projectId` leads on to. */
export function chainCount(projectId: number, dependencies: readonly Link[]): number {
  return dependencies.filter((d) => d.sourceProjectId === projectId).length;
}

/** Every project mapped to null when the chain can link to it, or to the reason it can't. */
export function projectChainTargets(
  sourceId: number,
  projects: readonly ProjectLike[],
  dependencies: readonly Link[],
): Map<number, string | null> {
  const name = projects.find((p) => p.id === sourceId)?.name ?? "another project";
  return new Map(
    projects.map((p) => [
        p.id,
        p.id === sourceId
          ? "the chain starts here"
          : !canLinkProject(p)
            ? p.status === "archived"
              ? "it's archived"
              : "you can only view it"
            : p.isPinned
              ? "Cannot chain pinned Projects"
              : isLinked(sourceId, p.id, dependencies)
                ? `already waits on ${name}`
                : wouldCreateCycle(dependencies, sourceId, p.id)
                  ? `${name} already depends on it`
                  : null,
    ]),
  );
}
