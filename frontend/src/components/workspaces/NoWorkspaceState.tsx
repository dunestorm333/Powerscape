import { Link } from "@tanstack/react-router";
import { Building2 } from "lucide-react";

/**
 * What the roadmap, the shared backlog and Team Overview show to someone who belongs to no
 * workspace (every membership removed): ask an admin, and the pages that still work without one.
 */
export function NoWorkspaceState({ page }: { page: string }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div data-no-workspace className="card max-w-md space-y-3 text-center">
        <Building2 size={28} aria-hidden className="mx-auto text-zinc-500" />
        <h1 className="text-base font-semibold">You're not in any workspace</h1>
        <p className="text-zinc-400">
          The {page} belongs to a workspace, and you aren't a member of one at the moment. Contact an admin to be added to a workspace.
        </p>
        <p className="text-sm text-zinc-500">
          Meanwhile{" "}
          <Link to="/board" className="text-indigo-300 underline underline-offset-2 hover:text-indigo-200">
            My board
          </Link>{" "}
          and your{" "}
          <Link to="/profile" className="text-indigo-300 underline underline-offset-2 hover:text-indigo-200">
            profile
          </Link>{" "}
          still work.
        </p>
      </div>
    </div>
  );
}
