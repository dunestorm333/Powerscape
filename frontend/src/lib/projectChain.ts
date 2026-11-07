/*
 * Chaining projects on the roadmap (§3.6): dropping a chain on a project makes it depend on the
 * one the chain started from (finish → start). Each project has one chain: it leads on to at
 * most one project and waits on at most one, so linked projects form single lines. The server
 * enforces the same rule.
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

/** The project `projectId` already leads on to, if any: its one chain is in use. */
export function chainedTo(projectId: number, dependencies: readonly Link[]): number | null {
  return dependencies.find((d) => d.sourceProjectId === projectId)?.targetProjectId ?? null;
}

/** The project `projectId` already waits on, if any. */
export function waitsOn(projectId: number, dependencies: readonly Link[]): number | null {
  return dependencies.find((d) => d.targetProjectId === projectId)?.sourceProjectId ?? null;
}

/** Every project mapped to null when the chain can link to it, or to the reason it can't. */
export function projectChainTargets(
  sourceId: number,
  projects: readonly ProjectLike[],
  dependencies: readonly Link[],
): Map<number, string | null> {
  const nameOf = (id: number) => projects.find((p) => p.id === id)?.name ?? "another project";
  const name = nameOf(sourceId);
  return new Map(
    projects.map((p) => {
      const waiting = waitsOn(p.id, dependencies);
      return [
        p.id,
        p.id === sourceId
          ? "the chain starts here"
          : !canLinkProject(p)
            ? p.status === "archived"
              ? "it's archived"
              : "you can only view it"
            : p.isPinned
              ? "Cannot chain pinned Projects"
              : wouldCreateCycle(dependencies, sourceId, p.id)
                ? `${name} already depends on it`
                : waiting !== null
                  ? `already waits on ${nameOf(waiting)}`
                  : null,
      ];
    }),
  );
}
