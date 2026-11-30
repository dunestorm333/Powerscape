import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "../shared/ui";

type Place = { pathname: string; search: string };

/** The same sheet stays open: the same page, showing the same task (a board's ?task=). */
function sameSheet(a: Place, b: Place): boolean {
  return a.pathname === b.pathname && new URLSearchParams(a.search).get("task") === new URLSearchParams(b.search).get("task");
}

/**
 * Holds back any in-app navigation that would close the sheet or show another task while it has
 * unsaved edits (the close button, Esc, a click outside, a link elsewhere, the browser's Back), until
 * the user picks what to do in the prompt. Navigation that keeps the same task open (a comment or
 * section jump) goes through. While dirty, closing or reloading the browser tab asks the browser to
 * warn too. Without a router (an isolated render) only the browser warning applies.
 */
export function useUnsavedChangesGuard(dirty: boolean) {
  const router = useRouter({ warn: false });
  const live = useRef({ dirty, released: false });
  useEffect(() => {
    live.current.dirty = dirty;
  }, [dirty]);
  // Settles the held navigation: true lets it through.
  const [settle, setSettle] = useState<((go: boolean) => void) | null>(null);
  const holding = useRef<((go: boolean) => void) | null>(null);

  useEffect(() => {
    if (!router) return;
    return router.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ currentLocation, nextLocation }) => {
        if (!live.current.dirty || live.current.released || sameSheet(currentLocation, nextLocation)) return false;
        // Already asking: a second attempt meanwhile is simply held back.
        if (holding.current) return true;
        return new Promise<boolean>((resolve) => {
          const done = (go: boolean) => {
            holding.current = null;
            setSettle(null);
            resolve(!go);
          };
          holding.current = done;
          setSettle(() => done);
        });
      },
    });
  }, [router]);

  // Gone while asking (the task was deleted under it): keep the user where they are.
  useEffect(() => () => holding.current?.(false), []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (live.current.released) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return {
    /** A navigation is being held while the prompt asks what to do. */
    prompting: settle !== null,
    /** Lets the held navigation through, and any later one: the edits are saved or dropped. */
    leave: () => {
      live.current.released = true;
      settle?.(true);
    },
    /** Cancels the held navigation; the sheet stays open with its edits. */
    stay: () => settle?.(false),
    /** Stops guarding: the sheet is closing for a reason that makes the edits moot (archived). */
    release: () => {
      live.current.released = true;
    },
    /**
     * For a change that isn't a navigation (the Pinned fly-in, which leaves the URL alone): runs `go`
     * straight away when there is nothing unsaved, else asks first and runs `go` once the edits are
     * saved or dropped, or `stay` if the user cancels.
     */
    confirm: (go: () => void, stay?: () => void) => {
      if (!live.current.dirty || live.current.released) return go();
      if (holding.current) return;
      const done = (ok: boolean) => {
        holding.current = null;
        setSettle(null);
        if (ok) go();
        else stay?.();
      };
      holding.current = done;
      setSettle(() => done);
    },
  };
}

/** Runs `go` once the fly-in's unsaved edits are dealt with (see `confirm` above), else `stay`. */
export type SheetGuard = (go: () => void, stay?: () => void) => void;

/** Asks what to do with unsaved edits before the sheet closes or shows another task. Esc is Cancel. */
export function UnsavedChangesDialog({
  open,
  busy,
  onSave,
  onDiscard,
  onCancel,
}: {
  open: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && !busy && onCancel()}
      title="Save your changes?"
      description="This task has changes that haven't been saved yet."
    >
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onDiscard} disabled={busy}>
          Discard
        </Button>
        <Button variant="primary" onClick={onSave} disabled={busy} autoFocus>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </Modal>
  );
}
