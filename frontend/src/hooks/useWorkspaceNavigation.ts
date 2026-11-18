import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback } from "react";
import { errorMessage } from "../api/client";
import { useMe } from "../queries/useAuth";
import { useSwitchWorkspace } from "../queries/useWorkspaces";
import { useUiStore } from "../stores/uiStore";

/**
 * Switching workspace from the switcher: an open project focus view closes (the project belongs
 * to the old workspace) and an open backlog task sheet with it; every other page stays where it
 * is and shows the new workspace.
 */
export function useSwitchFromSwitcher() {
  const router = useRouter();
  const navigate = useNavigate();
  const switcher = useSwitchWorkspace();
  const toast = useUiStore((s) => s.toast);
  const { mutate } = switcher;
  const switchTo = useCallback(
    (workspaceId: number, onSwitched?: () => void) => {
      const path = router.state.location.pathname;
      if (path.startsWith("/projects/")) void navigate({ to: "/" });
      else if (path === "/backlog") void navigate({ to: "/backlog", search: {} });
      mutate(workspaceId, {
        onSuccess: () => onSwitched?.(),
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      });
    },
    [router, navigate, mutate, toast],
  );
  return { switchTo, isPending: switcher.isPending };
}

/**
 * Opens something (a pin, a notification) that may live in another of the user's workspaces:
 * switches to that workspace first, then runs `go`. In the current workspace, or in none (My
 * board), `go` runs at once.
 */
export function useOpenInWorkspace() {
  const me = useMe();
  const switcher = useSwitchWorkspace();
  const toast = useUiStore((s) => s.toast);
  const { mutate } = switcher;
  return useCallback(
    (workspaceId: number | null | undefined, go: () => void) => {
      if (workspaceId == null || workspaceId === me.currentWorkspaceId) {
        go();
        return;
      }
      mutate(workspaceId, {
        onSuccess: go,
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      });
    },
    [me.currentWorkspaceId, mutate, toast],
  );
}
