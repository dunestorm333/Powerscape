/**
 * Who may change a project's dates or its phases' dates: its owner and admins (project,
 * workspace or Global), all of whom have an effective `admin` role. Editors keep every other edit.
 * The server enforces the same rule.
 */
export const canReschedule = (p: { myRole: string; status: string }) => p.myRole === "admin" && p.status !== "archived";

/** A live project the user can see but not reschedule: trying to move it warns instead. */
export const refusesMove = (p: { myRole: string; status: string }) => p.status !== "archived" && !canReschedule(p);

export const RESCHEDULE_NOTE = "Only the project owner or an admin can reschedule";

/**
 * Who may add a phase to a roadmap project: the same owner and admins who may reschedule it. My
 * board's columns are its owner's to add.
 */
export const canAddPhase = (p: { myRole: string; status: string }, personal: boolean) =>
  p.status !== "archived" && (personal ? p.myRole !== "viewer" : p.myRole === "admin");

export const ADD_PHASE_NOTE = "Only the project owner or an admin can add phases.";

/** The toast for a move the user can't make, naming the project's owner when known. */
export function moveRefusedMessage(ownerName: string | null | undefined): string {
  const owner = ownerName ? ` (${ownerName})` : "";
  return `You don't have access to move this project. Only the project owner${owner} or an admin can reschedule it.`;
}
