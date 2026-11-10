import { linkParts } from "./linkify";

const CHECKBOX_LINE = /^\s*[-*]\s+\[([ xX])\]\s+(\S.*)$/;
const FENCE_OPEN = /^\s*```/;
const FENCE_CLOSE = /^\s*```\s*$/;

/**
 * The fenced code blocks of a description's lines: from a line starting with ``` to the next line
 * that is only ```, or to the end when it is never closed. `end` is the block's last line, fences
 * included.
 */
export function codeBlocks(lines: string[]): { start: number; end: number; closed: boolean }[] {
  const blocks: { start: number; end: number; closed: boolean }[] = [];
  let start = -1;
  lines.forEach((line, i) => {
    if (start < 0) {
      if (FENCE_OPEN.test(line)) start = i;
    } else if (i > start && FENCE_CLOSE.test(line)) {
      blocks.push({ start, end: i, closed: true });
      start = -1;
    }
  });
  if (start >= 0) blocks.push({ start, end: lines.length - 1, closed: false });
  return blocks;
}

/**
 * Task descriptions are stored as plain text with Markdown-style markers: **bold**, *italic*,
 * ++underline++, `code` and ![alt](image address). Fenced ``` blocks hold code. Links are bare URLs.
 */
export type RichNode =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "image"; alt: string; src: string }
  | { kind: "code"; text: string }
  | { kind: "bold" | "italic" | "underline"; children: RichNode[] };

export type Mark = "bold" | "italic" | "underline";

export const MARKERS: Record<Mark, { open: string; close: string }> = {
  bold: { open: "**", close: "**" },
  italic: { open: "*", close: "*" },
  underline: { open: "++", close: "++" },
};

const MARKER_PATTERN = /`(?<code>[^`\n]+)`|!\[(?<alt>[^\]\n]*)\]\((?<src>[^)\s]+)\)|\*\*(?<bold>.+?)\*\*|\+\+(?<underline>.+?)\+\+|\*(?!\s)(?<italic>.+?)\*/g;

/** A checkbox line, shown ticked or not. */
export interface TaskItem {
  checked: boolean;
  children: RichNode[];
}

export type Block =
  | { kind: "heading"; level: number; children: RichNode[] }
  | { kind: "list"; items: RichNode[][] }
  | { kind: "tasks"; items: TaskItem[] }
  | { kind: "code"; text: string }
  | { kind: "paragraph"; children: RichNode[] };

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;

/** Splits a description into Markdown headers (# to ######), bullet lists (- or *) and paragraphs. */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: RichNode[][] | null = null;
  let tasks: TaskItem[] | null = null;

  const flush = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", children: parseRich(paragraph.join("\n")) });
    paragraph = [];
  };

  const lines = text.split("\n");
  const codeStarts = new Map(codeBlocks(lines).map((block) => [block.start, block]));
  let skipTo = -1;
  lines.forEach((line, index) => {
    if (index <= skipTo) return;
    const code = codeStarts.get(index);
    if (code) {
      flush();
      list = null;
      tasks = null;
      skipTo = code.end;
      blocks.push({ kind: "code", text: lines.slice(index + 1, code.closed ? code.end : code.end + 1).join("\n") });
      return;
    }
    const checkbox = CHECKBOX_LINE.exec(line);
    if (checkbox) {
      flush();
      list = null;
      if (!tasks) {
        tasks = [];
        blocks.push({ kind: "tasks", items: tasks });
      }
      tasks.push({ checked: checkbox[1] !== " ", children: parseRich(checkbox[2]!.trim()) });
      return;
    }
    tasks = null;
    const bullet = BULLET.exec(line);
    if (bullet) {
      flush();
      if (!list) {
        list = [];
        blocks.push({ kind: "list", items: list });
      }
      list.push(parseRich(bullet[1]));
      return;
    }
    list = null;
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: heading[1].length, children: parseRich(heading[2]) });
      return;
    }
    if (line.trim() === "") {
      flush();
      return;
    }
    paragraph.push(line);
  });
  flush();
  return blocks;
}

export function parseRich(text: string): RichNode[] {
  const nodes: RichNode[] = [];
  let last = 0;
  for (const match of text.matchAll(MARKER_PATTERN)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(...leaves(text.slice(last, start)));
    const groups = match.groups!;
    if (groups.code !== undefined) nodes.push({ kind: "code", text: groups.code });
    else if (groups.src !== undefined) {
      // Only web addresses are loaded; anything else stays as the text it was written as.
      nodes.push(/^https?:\/\//i.test(groups.src) ? { kind: "image", alt: groups.alt ?? "", src: groups.src } : { kind: "text", text: match[0] });
    } else if (groups.bold !== undefined) nodes.push({ kind: "bold", children: parseRich(groups.bold) });
    else if (groups.underline !== undefined) nodes.push({ kind: "underline", children: parseRich(groups.underline) });
    else nodes.push({ kind: "italic", children: parseRich(groups.italic!) });
    last = start + match[0].length;
  }
  if (last < text.length) nodes.push(...leaves(text.slice(last)));
  return nodes;
}

function leaves(text: string): RichNode[] {
  return linkParts(text);
}

/** The distinct URLs in a description, in order of appearance: link N is the Nth entry. */
export function linksIn(text: string): string[] {
  const seen = new Set<string>();
  const walk = (nodes: RichNode[]) => {
    for (const node of nodes) {
      if (node.kind === "link") seen.add(node.href);
      else if (node.kind === "bold" || node.kind === "italic" || node.kind === "underline") walk(node.children);
    }
  };
  walk(parseRich(text));
  return [...seen];
}

/** The text with its marker pair removed, when the selection is already wrapped in that mark. */
export function toggleMark(value: string, start: number, end: number, mark: Mark): { value: string; start: number; end: number } {
  const { open, close } = MARKERS[mark];
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);

  if (before.endsWith(open) && after.startsWith(close)) {
    const from = start - open.length;
    return {
      value: value.slice(0, from) + selected + value.slice(end + close.length),
      start: from,
      end: from + selected.length,
    };
  }
  if (selected.startsWith(open) && selected.endsWith(close) && selected.length >= open.length + close.length) {
    const inner = selected.slice(open.length, selected.length - close.length);
    return { value: before + inner + after, start, end: start + inner.length };
  }
  return {
    value: before + open + selected + close + after,
    start: start + open.length,
    end: start + open.length + selected.length,
  };
}
