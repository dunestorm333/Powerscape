/** Neutral grey a project is drawn in while it has no primary tag. */
export const NEUTRAL_PROJECT_COLOR = "#52525b";

/** Dotted outline classes for the neutral treatment on a bar or label dot (HTML elements). */
export const NEUTRAL_DOT_CLASS = "border border-dashed border-zinc-400";

/** A project's colour: its primary tag's colour, or the neutral grey when it is untagged. */
export function projectColor(project: { color: string | null }): string {
  return project.color ?? NEUTRAL_PROJECT_COLOR;
}

/** True while the project has no primary tag and is drawn neutral. */
export function isNeutralProject(project: { color: string | null }): boolean {
  return project.color === null;
}
