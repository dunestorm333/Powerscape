import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import type { TaskDTO } from "@powerscape/shared";
import { useEffect, useRef, useState, type RefObject } from "react";
import { browserStorage } from "../../../lib/expandedProjects";
import { readSheetWidth, writeSheetWidth } from "../../../lib/sheetWidth";
import { useUiStore } from "../../../stores/uiStore";
import { sheetSearch, type FlyoutControl, type SheetTarget } from "../canvasContext";

/**
 * The task sheet docked over the canvas: which task it shows (from the URL), opening and closing it with
 * focus returning to what opened it, keeping the selected row in view, and the panel's width.
 */
export function useTaskSheetRoute({
  personal,
  teamBoard,
  projectId,
  scrollRef,
  flyout,
}: {
  personal: boolean;
  teamBoard: boolean;
  projectId: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The Pinned fly-in: the panel follows it rather than the URL, and its width is kept on its own. */
  flyout?: FlyoutControl;
}) {
  const navigate = useNavigate();
  const boardPath = teamBoard ? "/unscheduled" : "/board";
  // The task panel's width, dragged by the user and kept in this browser.
  const [sheetWidth, setSheetWidth] = useState(() => readSheetWidth(browserStorage()));
  const changeSheetWidth = (width: number) => {
    setSheetWidth(width);
    writeSheetWidth(browserStorage(), width);
  };
  // The task sheet follows the URL (/projects/:id/tasks/:taskId); focus returns to what opened it.
  const { taskId: taskParam } = useParams({ strict: false }) as { taskId?: string };
  const { task: taskSearch } = useSearch({ strict: false }) as { task?: number };
  const sheetTaskId = flyout ? flyout.taskId : personal || teamBoard ? (taskSearch ?? null) : taskParam ? Number(taskParam) : null;
  const opener = useRef<HTMLElement | null>(null);

  // The sheet lies over the canvas's right side, which can leave the task it opened under it. Scroll
  // just enough to keep the selected row in the visible area left of the panel (the canvas's scroll
  // padding on that side is the panel's width while it is open).
  useEffect(() => {
    if (sheetTaskId === null) return;
    const frame = requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelector<HTMLElement>(`[data-task-row="${sheetTaskId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [sheetTaskId, scrollRef]);

  function openTask(task: TaskDTO, at?: SheetTarget) {
    if (flyout) {
      flyout.show(task.id);
      return;
    }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Jump again even when the sheet is already open at this part (the URL won't change).
    if (at !== undefined) useUiStore.getState().bumpSheetJump();
    if (personal || teamBoard) void navigate({ to: boardPath, search: (prev) => ({ ...prev, task: task.id, ...sheetSearch(at) }) });
    else
      void navigate({
        to: "/projects/$projectId/tasks/$taskId",
        params: { projectId: String(projectId), taskId: String(task.id) },
        search: sheetSearch(at),
      });
  }

  function closeTask() {
    if (flyout) {
      flyout.close();
      return;
    }
    const taskId = sheetTaskId;
    const closed = personal || teamBoard
      ? navigate({ to: boardPath, search: (prev) => ({ ...prev, task: undefined, comment: undefined, section: undefined }) })
      : navigate({ to: "/projects/$projectId", params: { projectId: String(projectId) } });
    void closed.then(() =>
      // After the canvas stops being inert: back to what opened the sheet, else the task's row.
      requestAnimationFrame(() => {
        const back = opener.current?.isConnected
          ? opener.current
          : scrollRef.current?.querySelector<HTMLElement>(`[data-task-row="${taskId}"] [data-task-open]`);
        back?.focus();
        opener.current = null;
      }),
    );
  }

  return { sheetTaskId, openTask, closeTask, sheetWidth, changeSheetWidth };
}
