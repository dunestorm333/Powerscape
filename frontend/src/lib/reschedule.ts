/**
 * Who may change a project's dates or its phases' dates: its owner and admins (project,
 * workspace or Global), all of whom have an effective `admin` role. Editors keep every other edit.
 * The server enforces the same rule.
 */
export const canReschedule = (p: { myRole: string; status: string }) => p.myRole === "admin" && p.status !== "archived";

export const RESCHEDULE_NOTE = "Only the project owner or an admin can reschedule";
