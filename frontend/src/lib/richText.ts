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

/** The kind of a list: bullets, numbers or checkboxes. */
export type ListStyle = "bullet" | "ordered" | "tasks";

/** A list line, with the lists nested under it. `checked` is set on checkbox items only. */
export interface ListItem {
  checked?: boolean;
  children: RichNode[];
  nested: ListBlock[];
}

/** A run of list lines of one style at one indent. `start` is an ordered list's first number. */
export interface ListBlock {
  kind: "list";
  style: ListStyle;
  start?: number;
  items: ListItem[];
}

export type Block =
  | { kind: "heading"; level: number; children: RichNode[] }
  | ListBlock
  | { kind: "code"; text: string }
  | { kind: "paragraph"; children: RichNode[] };

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(\s*)[-*]\s+(.*)$/;
const ORDERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;

/** The spaces the editor's Tab adds in front of a line, which nests a list item one level. */
export const INDENT = "  ";

/** The width of a line's leading whitespace, a tab counting as four columns. */
function indentWidth(space: string): number {
  let width = 0;
  for (const ch of space) width += ch === "\t" ? 4 : 1;
  return width;
}

interface ListLine {
  indent: number;
  style: ListStyle;
  number?: number;
  checked?: boolean;
  text: string;
}

/** A list line's indent, style and content, or null when the line is not a list item. */
function listLine(line: string): ListLine | null {
  const checkbox = CHECKBOX_LINE.exec(line);
  if (checkbox) return { indent: indentWidth(/^\s*/.exec(line)![0]), style: "tasks", checked: checkbox[1] !== " ", text: checkbox[2]!.trim() };
  const ordered = ORDERED.exec(line);
  if (ordered) return { indent: indentWidth(ordered[1]!), style: "ordered", number: Number(ordered[2]), text: ordered[3]! };
  const bullet = BULLET.exec(line);
  if (bullet) return { indent: indentWidth(bullet[1]!), style: "bullet", text: bullet[2]! };
  return null;
}

/**
 * Splits a description into Markdown headers (# to ######), lists and paragraphs. Lists are
 * bullets (- or *), numbers (1. or 1)) and checkboxes (- [ ] or - [x]); a line indented further
 * than the item above it nests under that item, at any depth and with any indent width.
 */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  // The open lists, outermost first, each with the indent of its items.
  let open: { indent: number; list: ListBlock }[] = [];

  const flush = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", children: parseRich(paragraph.join("\n")) });
    paragraph = [];
  };

  const addItem = (line: ListLine) => {
    while (open.length > 1 && open[open.length - 1]!.indent > line.indent) open.pop();
    // A first item indented further than the ones after it doesn't split the outer list.
    if (open.length === 1 && open[0]!.indent > line.indent) open[0]!.indent = line.indent;
    const top = open[open.length - 1];
    const item: ListItem = { children: parseRich(line.text), nested: [] };
    if (line.style === "tasks") item.checked = line.checked;
    if (top && top.indent === line.indent && top.list.style === line.style) {
      top.list.items.push(item);
      return;
    }
    const list: ListBlock = { kind: "list", style: line.style, items: [item] };
    if (line.style === "ordered") list.start = line.number;
    if (!top) {
      blocks.push(list);
      open = [{ indent: line.indent, list }];
    } else if (top.indent === line.indent) {
      // Another style at the same indent starts a new list beside this one.
      const parent = open[open.length - 2];
      if (parent) parent.list.items[parent.list.items.length - 1]!.nested.push(list);
      else blocks.push(list);
      open[open.length - 1] = { indent: line.indent, list };
    } else {
      top.list.items[top.list.items.length - 1]!.nested.push(list);
      open.push({ indent: line.indent, list });
    }
  };

  const lines = text.split("\n");
  const codeStarts = new Map(codeBlocks(lines).map((block) => [block.start, block]));
  let skipTo = -1;
  lines.forEach((line, index) => {
    if (index <= skipTo) return;
    const code = codeStarts.get(index);
    if (code) {
      flush();
      open = [];
      skipTo = code.end;
      blocks.push({ kind: "code", text: lines.slice(index + 1, code.closed ? code.end : code.end + 1).join("\n") });
      return;
    }
    const item = listLine(line);
    if (item) {
      flush();
      addItem(item);
      return;
    }
    open = [];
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
      // Only web addresses and this app's own image paths are loaded; anything else stays as the text it was written as.
      nodes.push(/^(https?:\/\/|\/api\/images\/)/i.test(groups.src) ? { kind: "image", alt: groups.alt ?? "", src: groups.src } : { kind: "text", text: match[0] });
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

/**
 * Indents (or, with `outdent`, outdents) every line the selection touches by one INDENT, keeping
 * the same text selected. A selection that ends at the very start of a line leaves that line alone.
 * Outdenting removes up to one indent's spaces, or one tab, from each line. `from`, `to` and
 * `text` give the part of `value` that changed and its replacement, so an editor can apply the
 * edit as one undoable insertion. Returns null when nothing would change.
 */
export function indentLines(
  value: string,
  start: number,
  end: number,
  outdent: boolean,
): { value: string; start: number; end: number; from: number; to: number; text: string } | null {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const newline = value.indexOf("\n", last);
  const to = newline < 0 ? value.length : newline;
  const original = value.slice(from, to);

  let lineStart = from;
  let newStart = start;
  // The end moves by every line's change up to its own: whole lines before it, part of its own.
  let newEnd = end;
  const text = original
    .split("\n")
    .map((line) => {
      const removed = outdent ? (line.startsWith("\t") ? 1 : /^ {0,2}/.exec(line)![0].length) : 0;
      // A caret inside the removed spaces moves to the line's start; one after them moves back with the text.
      const shift = (pos: number) => (outdent ? -Math.min(removed, pos - lineStart) : INDENT.length);
      if (lineStart <= start) newStart = start + shift(start);
      if (lineStart <= end) newEnd += shift(end);
      lineStart += line.length + 1;
      return outdent ? line.slice(removed) : INDENT + line;
    })
    .join("\n");
  if (text === original) return null;
  return { value: value.slice(0, from) + text + value.slice(to), start: newStart, end: newEnd, from, to, text };
}
