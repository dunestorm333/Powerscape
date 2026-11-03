import type { TaskDTO } from "@powerscape/shared";
import { useState } from "react";
import { useMoveToBacklog } from "../../queries/useBacklog";
import { Button, ErrorText, Modal } from "../shared/ui";

/**
 * Confirms moving a task to the workspace's shared backlog. It works for any task the user can
 * edit, whoever owns it: the task leaves its phase or board (with its sub-tasks) and keeps its
 * owner, but loses its reminder, because backlog tasks have none.
 */
export function MoveToBacklogDialog({
  task,
  subtaskCount,
  place,
  open,
  onOpenChange,
  onMoved,
}: {
  task: TaskDTO;
  subtaskCount: number;
  /** "phase" on the roadmap, "board" on the personal board. */
  place: "phase" | "board";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMoved?: () => void;
}) {
  const move = useMoveToBacklog();
  return (
    <Modal open={open} onOpenChange={(o) => !move.isPending && onOpenChange(o)} title="Move to the backlog?">
      <div className="space-y-3 text-sm text-zinc-300">
        <p>
          “{task.title}” will leave {place === "board" ? "your board" : "its phase"} and move to the workspace's
          shared backlog. Its owner stays the same.
        </p>
        {subtaskCount > 0 && (
          <p className="text-zinc-400">
            Its {subtaskCount} sub-task{subtaskCount === 1 ? "" : "s"} move with it.
          </p>
        )}
        <p className="text-zinc-400">Backlog tasks have no reminder, so its reminder is cleared.</p>
        {move.isError && <ErrorText error={move.error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)} disabled={move.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={move.isPending}
            onClick={() =>
              move.mutate(
                { id: task.id },
                {
                  onSuccess: () => {
                    onOpenChange(false);
                    onMoved?.();
                  },
                },
              )
            }
          >
            {move.isPending ? "Moving…" : "Move to backlog"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** "Move to backlog…" for the task sheet's footer. */
export function MoveToBacklogButton(props: Omit<Parameters<typeof MoveToBacklogDialog>[0], "open" | "onOpenChange">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Move to backlog…</Button>
      <MoveToBacklogDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}
