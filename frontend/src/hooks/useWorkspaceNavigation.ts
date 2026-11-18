import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback } from "react";
import { errorMessage } from "../api/client";
import { useMe } from "../queries/useAuth";
import { useSwitchWorkspace } from "../queries/useWorkspaces";
import { useUiStore } from "../stores/uiStore";

/** How long the page's fade-out takes (pageOut, or the reduced-motion cross-fade), with a margin. */
const FADE_OUT_MS = 160;

/**
 * Switches workspace with the page transition: the page fades out first, and only then does the
 * switch run, so the old page never shows the new workspace's data (or none) while it leaves; the
 * new page rises in once the switch is done.
 */
function useAnimatedSwitch() {
  const { mutate, isPending } = useSwitchWorkspace();
  const toast = useUiStore((s) => s.toast);
  const start = useUiStore((s) => s.startWorkspaceSwitch);
  const run = useCallback(
    (workspaceId: number, onSuccess: () => void) => {
      start();
      setTimeout(
        () =>
          mutate(workspaceId, {
            onSuccess,
            onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
          }),
        FADE_OUT_MS,
      );
    },
    [mutate, toast, start],
  );
  return { run, isPending };
}

/**
 * Switching workspace from the switcher: an open project focus view closes (the project belongs
 * to the old workspace) and an open backlog task sheet with it; every other page stays where it
 * is and shows the new workspace.
 */
export function useSwitchFromSwitcher() {
  const router = useRouter();
  const navigate = useNavigate();
  const { run, isPending } = useAnimatedSwitch();
  const switchTo = useCallback(
    (workspaceId: number, onSwitched?: () => void) => {
      const path = router.state.location.pathname;
      if (path.startsWith("/projects/")) void navigate({ to: "/" });
      else if (path === "/backlog") void navigate({ to: "/backlog", search: {} });
      run(workspaceId, () => onSwitched?.());
    },
    [router, navigate, run],
  );
  return { switchTo, isPending };
}

/**
 * Opens something (a pin, a notification) that may live in another of the user's workspaces:
 * switches to that workspace first, then runs `go`. In the current workspace, or in none (My
 * board), `go` runs at once.
 */
export function useOpenInWorkspace() {
  const me = useMe();
  const { run } = useAnimatedSwitch();
  return useCallback(
    (workspaceId: number | null | undefined, go: () => void) => {
      if (workspaceId == null || workspaceId === me.currentWorkspaceId) {
        go();
        return;
      }
      run(workspaceId, go);
    },
    [me.currentWorkspaceId, run],
  );
}
