/*
 * The activity section's UI helpers (Phase 6.15). The sentences themselves are written in
 * @powerscape/shared (`describeActivity`); this adds the header summary, times and paging.
 */
import { activityText, type ActivityEntryDTO, type ActivityPageDTO, type ActivityTextOptions } from "@powerscape/shared";
import { relativeTime } from "./notifications";

export { relativeTime };

/** The exact time for a hover title: "12 Nov 2026, 14:05". */
export function exactTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The entries of every loaded page, newest first, each once (a page boundary can repeat one). */
export function activityEntries(pages: readonly ActivityPageDTO[] | undefined): ActivityEntryDTO[] {
  const seen = new Set<string>();
  const out: ActivityEntryDTO[] = [];
  for (const page of pages ?? []) {
    for (const e of page.entries) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
    }
  }
  return out;
}

/** The collapsed header's summary after "Activity": "12 · Sam moved it to Review 3 h ago". */
export function activitySummary(
  first: ActivityPageDTO | undefined,
  opts: ActivityTextOptions,
  now: number,
): string | null {
  if (!first) return null;
  const latest = first.entries[0];
  if (first.total === 0 || !latest) return "No activity yet";
  const when = relativeTime(latest.createdAt, now);
  return `${first.total} · ${activityText(latest, opts)}${when ? ` ${when}` : ""}`;
}

/** "undone by Alex 5 min ago", or null for an entry that stands. */
export function undoneText(entry: ActivityEntryDTO, now: number): string | null {
  if (!entry.undone) return null;
  const when = relativeTime(entry.undone.at, now);
  return `undone by ${entry.undone.by.name}${when ? ` ${when}` : ""}`;
}
