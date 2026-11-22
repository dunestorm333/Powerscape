import { referenceToken, REFERENCE_TOKEN_PATTERN, type ReferenceCandidateDTO } from "@powerscape/shared";

/*
 * The comment composer's task references, the twin of lib/mentions.ts. The textarea
 * shows a reference as "!Title", which is what the reader of the composer sees, while the stored
 * text holds the token `![task:<id>]`, so a later rename of the task shows its new title. The
 * composer keeps the tasks chosen from the picker (or found in a comment being edited) and swaps
 * each "!Title" for its token on submit; text that only looks like a reference (typed by hand, or
 * a chosen title later edited) stays plain text. Older comments store `!![task:<id>]`: they are
 * read the same way and saved back in the current form.
 */

/** A task referenced in the composer: its id and the title the textarea shows after "!". */
export interface ChosenReference {
  id: number;
  title: string;
}

/** Where a chosen reference sits in the composer's text: `start` is its "!", `end` just past the title. */
export interface ReferenceMatch {
  start: number;
  end: number;
  id: number;
}

/**
 * The chosen references in the composer's text. Titles are arbitrary text, so this is a literal
 * scan (no regex, no word boundary): left to right, at every "!" the longest chosen title wins. A
 * "!" straight after another "!" never starts one, so "!!Title" typed by hand stays text rather than
 * storing a token that reads as the older `!![task:<id>]` form and swallows the first "!".
 */
export function referenceMatches(text: string, refs: readonly ChosenReference[]): ReferenceMatch[] {
  const byTitle = new Map<string, number>();
  for (const r of refs) if (r.title !== "" && !byTitle.has(r.title)) byTitle.set(r.title, r.id);
  if (byTitle.size === 0) return [];
  const titles = [...byTitle.keys()].sort((a, b) => b.length - a.length);
  const out: ReferenceMatch[] = [];
  let i = 0;
  while (i < text.length) {
    const hit = text[i] === "!" && text[i - 1] !== "!" ? titles.find((t) => text.startsWith(t, i + 1)) : undefined;
    if (hit) {
      out.push({ start: i, end: i + 1 + hit.length, id: byTitle.get(hit)! });
      i += 1 + hit.length;
    } else {
      i += 1;
    }
  }
  return out;
}

/**
 * The composer's text as stored: each "!<chosen title>" becomes that task's token, and anything
 * that matches no chosen title is kept as typed — which includes a raw token left over from
 * editing an unavailable reference.
 */
export function toStoredRefs(text: string, refs: readonly ChosenReference[]): string {
  let out = "";
  let last = 0;
  for (const m of referenceMatches(text, refs)) {
    out += text.slice(last, m.start) + referenceToken(m.id);
    last = m.end;
  }
  return out + text.slice(last);
}

/**
 * A stored comment's reference tokens as composer text, for editing: each as "!Title" with the
 * references that turn the titles back into the same tokens. Unlike `toEditableText`, an
 * unavailable reference (`titleOf` returns null — deleted or out of the reader's sight) keeps a raw
 * token as text (in the current form): its title can't be re-chosen from the picker, and
 * `toStoredRefs` passes the untouched token straight back, so the reference survives the edit
 * round-trip. A known title is inserted without a trailing space, because a space the user didn't
 * type would end up stored.
 */
export function toEditableTextRefs(body: string, titleOf: (taskId: number) => string | null): { text: string; refs: ChosenReference[] } {
  const refs: ChosenReference[] = [];
  const text = body.replace(REFERENCE_TOKEN_PATTERN, (_token, raw: string) => {
    const id = Number(raw);
    const title = titleOf(id);
    if (title === null) return referenceToken(id);
    if (!refs.some((r) => r.id === id)) refs.push({ id, title });
    return `!${title}`;
  });
  return { text, refs };
}

/** Longest a reference query (the text typed after "!") can grow before the picker gives up. */
const MAX_QUERY = 40;

/**
 * The reference being typed at the caret: where its "!" is and what follows it. Like a mention's
 * "@", a "!" counts when it starts the text or follows white space or an opening bracket, so the
 * "!" ending a word ("great!") or doubled ("!!") never opens the picker; the query may hold spaces
 * inside ("!Ship the re") but doesn't end with one, and has no line break, "@" or "!" — a "!" in
 * the query reads as the start of a fresh trigger and ends it.
 */
export function referenceQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("!");
  if (at < 0) return null;
  const query = before.slice(at + 1);
  // A space ends the query for now ("!Ship " after picking Ship); typing on ("!Ship t") resumes it.
  if (query.length > MAX_QUERY || /[\n@!]/.test(query) || /^\s|\s$/.test(query)) return null;
  if (at > 0 && !/[\s([{"']/.test(before[at - 1]!)) return null;
  return { start: at, query };
}

/**
 * The candidates matching a query, best first: titles starting with it, then titles with a word
 * starting with it, then titles or parent titles containing it — the parent title counts like a
 * mention's email does, so "!back" finds "Fix login" under "Backlog cleanup". An empty query
 * lists everything by title.
 */
export function filterReferences(candidates: readonly ReferenceCandidateDTO[], query: string, limit = 8): ReferenceCandidateDTO[] {
  const q = query.trim().toLowerCase();
  const rank = (c: ReferenceCandidateDTO): number => {
    const title = c.title.toLowerCase();
    if (q === "" || title.startsWith(q)) return 0;
    if (title.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    if (title.includes(q) || (c.parentTitle ?? "").toLowerCase().includes(q)) return 2;
    return -1;
  };
  return candidates
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.c.title.localeCompare(b.c.title))
    .slice(0, limit)
    .map((x) => x.c);
}

/** Replaces the query typed at `start`..`caret` with "!Title " and returns the new text and caret. */
export function insertReference(text: string, start: number, caret: number, title: string): { text: string; caret: number } {
  const inserted = `!${title} `;
  const after = text.slice(caret).replace(/^ /, "");
  return { text: text.slice(0, start) + inserted + after, caret: start + inserted.length };
}
