import { codeBlocks } from "./richText";

const CHECKLIST_LINE = /^\s*[-*+]\s+\[([ xX])\]\s+(\S.*)$/;
/** A bullet or numbered list marker at the start of a line: `-`, `*`, `+`, `1.` or `1)`. */
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;

export interface ChecklistItem {
  title: string;
  done: boolean;
}

/** A task title is at most 300 characters. */
const item = (title: string, done: boolean): ChecklistItem => ({ title: title.trim().slice(0, 300), done });

/**
 * The sub-tasks to create from pasted text, in order. A Markdown checklist gives one item per
 * checkbox line (`- [ ] text`, `- [x] text`), ticked ones done, and its other lines are ignored.
 * Text without checkboxes gives one item per non-empty line when it has two or more, with any
 * bullet or number marker taken off. A single plain line gives nothing, so it pastes as usual.
 * Lines inside a code block are never items.
 */
export function checklistItems(text: string): ChecklistItem[] {
  const all = text.split(/\r?\n/);
  const inCode = new Set<number>();
  for (const block of codeBlocks(all)) for (let i = block.start; i <= block.end; i++) inCode.add(i);
  const lines = all.filter((line, i) => !inCode.has(i) && line.trim() !== "");

  const checked = lines.flatMap((line) => {
    const match = CHECKLIST_LINE.exec(line);
    return match ? [item(match[2]!, match[1] !== " ")] : [];
  });
  if (checked.length > 0) return checked;
  if (lines.length < 2) return [];
  return lines.map((line) => item(line.replace(LIST_MARKER, ""), false)).filter((i) => i.title !== "");
}
