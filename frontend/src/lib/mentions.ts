import { FORMER_MEMBER, mentionToken, MENTION_TOKEN_PATTERN, type MentionCandidateDTO } from "@powerscape/shared";

/*
 * The comment composer's mentions. The textarea shows a mention as "@Name", which is
 * what the person reads, while the stored text holds the token `@[user:<id>]`. The composer keeps
 * the people chosen from the picker (or found in a comment being edited) and swaps each "@Name" for
 * its token on submit; text that only looks like a mention (typed by hand, or a chosen name later
 * edited) stays plain text.
 */

/** A person mentioned in the composer: their id and the name the textarea shows after "@". */
export interface ChosenMention {
  id: number;
  name: string;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The composer's text as stored: each "@Name" of a chosen person becomes their token. Longer names
 * are matched first, and a name must end at a word boundary, so "@Sam" doesn't eat "@Samantha".
 */
export function toStoredBody(text: string, mentions: readonly ChosenMention[]): string {
  let out = "";
  let last = 0;
  for (const m of mentionMatches(text, mentions)) {
    out += text.slice(last, m.start) + mentionToken(m.id);
    last = m.end;
  }
  return out + text.slice(last);
}

/** Where a chosen mention sits in the composer's text: `start` is its "@", `end` just past the name. */
export interface MentionMatch {
  start: number;
  end: number;
  id: number;
}

/** The chosen people's "@Name" in the composer's text, by the rules `toStoredBody` stores them with. */
export function mentionMatches(text: string, mentions: readonly ChosenMention[]): MentionMatch[] {
  const byName = new Map<string, number>();
  for (const m of mentions) if (m.name !== "" && !byName.has(m.name)) byName.set(m.name, m.id);
  if (byName.size === 0) return [];
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`@(${names.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}_])`, "gu");
  return [...text.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length, id: byName.get(m[1]!)! }));
}

/**
 * A stored comment as composer text, for editing: each token as "@Name" (a user no longer listed
 * reads "@Former member"), with the mentions that turn the names back into the same tokens.
 */
export function toEditableText(body: string, nameOf: (userId: number) => string | null): { text: string; mentions: ChosenMention[] } {
  const mentions: ChosenMention[] = [];
  const text = body.replace(MENTION_TOKEN_PATTERN, (_token, raw: string) => {
    const id = Number(raw);
    const name = nameOf(id) ?? FORMER_MEMBER;
    if (!mentions.some((m) => m.id === id)) mentions.push({ id, name });
    return `@${name}`;
  });
  return { text, mentions };
}

/** Longest a mention query (the text typed after "@") can grow before the picker gives up. */
const MAX_QUERY = 40;

/**
 * The mention being typed at the caret: where its "@" is and what follows it. An "@" counts when it
 * starts the text or follows white space or an opening bracket (so an email address doesn't open
 * the picker); the query may hold spaces inside ("@Sam Le") but doesn't end with one, and has no
 * line break or another "@".
 */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  const query = before.slice(at + 1);
  // A space ends the query for now ("@Sam " after picking Sam); typing on ("@Sam L") resumes it.
  if (query.length > MAX_QUERY || /[\n@]/.test(query) || /^\s|\s$/.test(query)) return null;
  if (at > 0 && !/[\s([{"']/.test(before[at - 1]!)) return null;
  return { start: at, query };
}

/**
 * The candidates matching a query, best first: names starting with it, then names with a word
 * starting with it, then names or emails containing it. An empty query lists everyone by name.
 */
export function filterCandidates(candidates: readonly MentionCandidateDTO[], query: string, limit = 8): MentionCandidateDTO[] {
  const q = query.trim().toLowerCase();
  const rank = (c: MentionCandidateDTO): number => {
    const name = c.displayName.toLowerCase();
    if (q === "" || name.startsWith(q)) return 0;
    if (name.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    if (name.includes(q) || c.email.toLowerCase().includes(q)) return 2;
    return -1;
  };
  return candidates
    .map((c) => ({ c, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.c.displayName.localeCompare(b.c.displayName))
    .slice(0, limit)
    .map((x) => x.c);
}

/** Replaces the query typed at `start`..`caret` with "@Name " and returns the new text and caret. */
export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const inserted = `@${name} `;
  const after = text.slice(caret).replace(/^ /, "");
  return { text: text.slice(0, start) + inserted + after, caret: start + inserted.length };
}
