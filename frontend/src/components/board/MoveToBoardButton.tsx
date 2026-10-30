import { useState } from "react";
import type { TaskDTO } from "@powerscape/shared";
import { Button, ErrorText, Modal } from "../shared/ui";
import { useMoveToBoard } from "../../queries/usePersonalBoard";

/**
 * Confirms moving a task to the user's personal board: any task they can edit, whoever owns it.
 * It spells out that the task leaves the roadmap and becomes theirs; its sub-tasks go along.
 */
export function MoveToBoardDialog({
  task,
  ownerName,
  isOwner,
  subtaskCount,
  open,
  onOpenChange,
  onMoved,
}: {
  task: TaskDTO;
  ownerName: string;
  isOwner: boolean;
  subtaskCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMoved?: () => void;
}) {
  const move = useMoveToBoard();
  return (
    <Modal open={open} onOpenChange={(o) => !move.isPending && onOpenChange(o)} title="Move to your board?">
      <div className="space-y-3 text-sm text-zinc-300">
        <p>
          “{task.title}” will be taken off the roadmap and added to your personal board
          {isOwner ? "." : `, and its owner changes from ${ownerName} to you.`}
        </p>
        {subtaskCount > 0 && (
          <p className="text-zinc-400">
            Its {subtaskCount} sub-task{subtaskCount === 1 ? "" : "s"} move with it{isOwner ? "" : " and become yours too"}.
          </p>
        )}
        {task.parentId !== null && <p className="text-zinc-400">It is a sub-task, so it becomes a task of its own on your board.</p>}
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
            {move.isPending ? "Moving…" : "Move to my board"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** "Move to my board" for the task sheet's footer. */
export function MoveToBoardButton(props: Omit<Parameters<typeof MoveToBoardDialog>[0], "open" | "onOpenChange">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Move to my board</Button>
      <MoveToBoardDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}
