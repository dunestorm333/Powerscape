/**
 * The user's background (the Profile page): the image, covering the window behind the whole app,
 * under a wash of the theme's page colour so cards and text stay legible. The header, sidebar and
 * page surfaces frost over it; a project's focus view is see-through over it (ProjectFocusOverlay).
 */
export function BoardBackground({ url }: { url: string }) {
  return (
    <div aria-hidden data-board-background className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("${url}")` }} />
      <div className="absolute inset-0 bg-zinc-950/45" />
    </div>
  );
}
