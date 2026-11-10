import { codeBlocks } from "./richText";

const CHECKLIST_LINE = /^\s*[-*]\s+\[([ xX])\]\s+(\S.*)$/;

export interface ChecklistItem {
  title: string;
  done: boolean;
}

/**
 * The Markdown checkbox lines (`- [ ] text`, `- [x] text`) in pasted text, in order. Lines inside a
 * code block are not items. Titles are cut to the 300 characters a task allows.
 */
export function checklistItems(text: string): ChecklistItem[] {
  const lines = text.split(/\r?\n/);
  const inCode = new Set<number>();
  for (const block of codeBlocks(lines)) for (let i = block.start; i <= block.end; i++) inCode.add(i);
  const items: ChecklistItem[] = [];
  lines.forEach((line, i) => {
    const match = inCode.has(i) ? null : CHECKLIST_LINE.exec(line);
    if (match) items.push({ title: match[2]!.trim().slice(0, 300), done: match[1] !== " " });
  });
  return items;
}
