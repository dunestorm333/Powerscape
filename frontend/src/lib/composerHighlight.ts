import { REFERENCE_TOKEN_PATTERN } from "@powerscape/shared";
import { mentionMatches, type ChosenMention } from "./mentions";
import { referenceMatches, type ChosenReference } from "./references";

/*
 * What the comment composer highlights while the comment is written: the same "@Name" and "!Title"
 * runs that are stored as tokens on submit, plus the raw token an unavailable reference keeps
 * while its comment is edited. The composer draws these behind its textarea, so the segments
 * together hold exactly the textarea's text.
 */

export type ComposerHighlightKind = "mention" | "reference" | "unavailable";

export type ComposerSegment = { kind: "text"; text: string } | { kind: ComposerHighlightKind; text: string; id: number };

/**
 * Splits the composer's text into plain runs and highlighted ones. Where two runs would overlap
 * (a chosen title that contains "@Name", say) the one that starts first wins, as on submit.
 */
export function composerSegments(text: string, mentions: readonly ChosenMention[], refs: readonly ChosenReference[]): ComposerSegment[] {
  const runs: { start: number; end: number; id: number; kind: ComposerHighlightKind }[] = [
    ...mentionMatches(text, mentions).map((m) => ({ ...m, kind: "mention" as const })),
    ...referenceMatches(text, refs).map((m) => ({ ...m, kind: "reference" as const })),
    ...[...text.matchAll(REFERENCE_TOKEN_PATTERN)].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
      id: Number(m[1]),
      kind: "unavailable" as const,
    })),
  ].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: ComposerSegment[] = [];
  let last = 0;
  for (const r of runs) {
    if (r.start < last) continue;
    if (r.start > last) out.push({ kind: "text", text: text.slice(last, r.start) });
    out.push({ kind: r.kind, text: text.slice(r.start, r.end), id: r.id });
    last = r.end;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}
