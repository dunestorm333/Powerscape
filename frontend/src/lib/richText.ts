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
 * ++underline++, ~~strikethrough~~, `code`, [text](address) and ![alt](image address). Fenced ```
 * blocks hold code. Bare URLs are links too.
 */
export type RichNode =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "image"; alt: string; src: string }
  | { kind: "code"; text: string }
  | { kind: "bold" | "italic" | "underline" | "strike"; children: RichNode[] };

export type Mark = "bold" | "italic" | "underline" | "strike" | "code";

export const MARKERS: Record<Mark, { open: string; close: string }> = {
  bold: { open: "**", close: "**" },
  italic: { open: "*", close: "*" },
  underline: { open: "++", close: "++" },
  strike: { open: "~~", close: "~~" },
  code: { open: "`", close: "`" },
};

const MARKER_PATTERN =
  /`(?<code>[^`\n]+)`|!\[(?<alt>[^\]\n]*)\]\((?<src>[^)\s]+)\)|\[(?<label>[^\]\n]+)\]\((?<href>[^)\s]+)\)|\*\*(?<bold>.+?)\*\*|\+\+(?<underline>.+?)\+\+|~~(?<strike>.+?)~~|\*(?!\s)(?<italic>.+?)\*/g;

/** A Markdown link's address as a safe href (web and mail addresses only), or null. */
function linkHref(href: string): string | null {
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (/^www\./i.test(href)) return `https://${href}`;
  return null;
}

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
  | { kind: "quote"; children: Block[] }
  | { kind: "rule" }
  | { kind: "paragraph"; children: RichNode[] };

const HEADING = /^(#{1,6})\s+(.*)$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const RULE = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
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
 * Splits a description into Markdown headers (# to ######), lists, code blocks, quotes (> lines,
 * which hold blocks of their own), horizontal rules (---, *** or ___) and paragraphs. Lists are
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
    // A rule comes before lists, so "- - -" is a line rather than a bullet.
    if (RULE.test(line)) {
      flush();
      open = [];
      blocks.push({ kind: "rule" });
      return;
    }
    if (QUOTE.test(line)) {
      flush();
      open = [];
      const quoted: string[] = [];
      let next = index;
      for (; next < lines.length && QUOTE.test(lines[next]!); next++) quoted.push(QUOTE.exec(lines[next]!)![1]!);
      skipTo = next - 1;
      blocks.push({ kind: "quote", children: parseBlocks(quoted.join("\n")) });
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
    } else if (groups.href !== undefined) {
      const href = linkHref(groups.href);
      nodes.push(href ? { kind: "link", text: groups.label!, href } : { kind: "text", text: match[0] });
    } else if (groups.bold !== undefined) nodes.push({ kind: "bold", children: parseRich(groups.bold) });
    else if (groups.underline !== undefined) nodes.push({ kind: "underline", children: parseRich(groups.underline) });
    else if (groups.strike !== undefined) nodes.push({ kind: "strike", children: parseRich(groups.strike) });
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
export function indentLines(value: string, start: number, end: number, outdent: boolean): LineEdit | null {
  return editLineStarts(value, start, end, (line) =>
    outdent ? { remove: line.startsWith("\t") ? 1 : /^ {0,2}/.exec(line)![0].length, add: "" } : { remove: 0, add: INDENT },
  );
}

/** An edit to a description: the new text and selection. */
export interface Edit {
  value: string;
  start: number;
  end: number;
}

/** An edit to whole lines: `value.slice(from, to)` of the old text became `text`. */
export interface LineEdit extends Edit {
  from: number;
  to: number;
  text: string;
}

/**
 * The lines a selection touches, from the start of the first to the end of the last. A selection
 * that ends at the very start of a line leaves that line out.
 */
function touchedLines(value: string, start: number, end: number): { from: number; to: number; lines: string[] } {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const newline = value.indexOf("\n", last);
  const to = newline < 0 ? value.length : newline;
  return { from, to, lines: value.slice(from, to).split("\n") };
}

/**
 * Changes the start of every line the selection touches: `change` says how many characters to
 * remove from the line's start and what to put there instead. The selection keeps the same text:
 * a caret inside the removed part lands just after what was added. Returns null when nothing
 * would change.
 */
function editLineStarts(value: string, start: number, end: number, change: (line: string, index: number) => { remove: number; add: string }): LineEdit | null {
  const { from, to, lines } = touchedLines(value, start, end);
  const changes = lines.map(change);
  const text = lines.map((line, i) => changes[i]!.add + line.slice(changes[i]!.remove)).join("\n");
  if (text === value.slice(from, to)) return null;
  const map = (pos: number) => {
    if (pos < from) return pos;
    if (pos > to) return pos + text.length - (to - from);
    let oldStart = from;
    let newStart = from;
    for (let i = 0; i < lines.length; i++) {
      const { remove, add } = changes[i]!;
      const line = lines[i]!;
      if (pos <= oldStart + line.length) return newStart + add.length + Math.max(0, pos - oldStart - remove);
      oldStart += line.length + 1;
      newStart += add.length + line.length - remove + 1;
    }
    return pos;
  };
  return { value: value.slice(0, from) + text + value.slice(to), start: map(start), end: map(end), from, to, text };
}

const HEADING_PREFIX = /^(#{1,6})(?:[ \t]+|$)/;

/**
 * Makes the selected lines headers of `level` (1 for #, 2 for ##, …), replacing any other header
 * level, or turns them back into plain lines when they all already are that level. Blank lines in
 * a selection of several are left alone.
 */
export function toggleHeading(value: string, start: number, end: number, level: number): LineEdit | null {
  const { lines } = touchedLines(value, start, end);
  const skip = (line: string) => lines.length > 1 && line.trim() === "";
  const all = lines.every((line) => skip(line) || HEADING_PREFIX.exec(line)?.[1]!.length === level);
  return editLineStarts(value, start, end, (line) => {
    if (skip(line)) return { remove: 0, add: "" };
    const remove = HEADING_PREFIX.exec(line)?.[0].length ?? 0;
    return { remove, add: all ? "" : `${"#".repeat(level)} ` };
  });
}

const LIST_PREFIX = /^([ \t]*)(?:(?<task>[-*][ \t]+\[[ xX]\])(?:[ \t]+|$)|(?<number>\d{1,9}[.)])(?:[ \t]+|$)|(?<bullet>[-*])(?:[ \t]+|$))/;

/** A line's list marker: its style, its indent and the length of indent plus marker. */
function listPrefix(line: string): { style: ListStyle | null; indent: string; length: number } {
  const m = LIST_PREFIX.exec(line);
  const indent = /^[ \t]*/.exec(line)![0];
  if (!m) return { style: null, indent, length: indent.length };
  const style: ListStyle = m.groups!.task ? "tasks" : m.groups!.number ? "ordered" : "bullet";
  return { style, indent, length: m[0].length };
}

/**
 * Makes the selected lines items of a bullet, numbered or checkbox list, keeping their indent and
 * replacing any other list marker; numbers count up from 1 at each indent. When every line is
 * already that kind of item, the markers are removed instead. Blank lines in a selection of
 * several are left alone.
 */
export function toggleList(value: string, start: number, end: number, style: ListStyle): LineEdit | null {
  const { lines } = touchedLines(value, start, end);
  const skip = (line: string) => lines.length > 1 && line.trim() === "";
  const all = lines.every((line) => skip(line) || listPrefix(line).style === style);
  // The next number at each indent: a shallower line restarts the counts below it.
  const counts = new Map<number, number>();
  return editLineStarts(value, start, end, (line) => {
    if (skip(line)) return { remove: 0, add: "" };
    const prefix = listPrefix(line);
    if (all) return { remove: prefix.length, add: prefix.indent };
    const depth = indentWidth(prefix.indent);
    for (const key of counts.keys()) if (key > depth) counts.delete(key);
    const n = counts.get(depth) ?? 1;
    counts.set(depth, n + 1);
    const marker = style === "bullet" ? "- " : style === "tasks" ? "- [ ] " : `${n}. `;
    return { remove: prefix.length, add: prefix.indent + marker };
  });
}

const QUOTE_PREFIX = /^ {0,3}>[ \t]?/;

/**
 * Quotes the selected lines with "> ", or unquotes them when they all already are quoted. Blank
 * lines inside a selection of several get a bare ">", so the quote stays one block.
 */
export function toggleQuote(value: string, start: number, end: number): LineEdit | null {
  const { lines } = touchedLines(value, start, end);
  const all = lines.every((line) => QUOTE_PREFIX.test(line));
  return editLineStarts(value, start, end, (line) => {
    if (all) return { remove: QUOTE_PREFIX.exec(line)![0].length, add: "" };
    if (QUOTE_PREFIX.test(line)) return { remove: 0, add: "" };
    return { remove: 0, add: lines.length > 1 && line.trim() === "" ? ">" : "> " };
  });
}

/**
 * Puts the selected lines in a fenced code block, keeping them selected; on a blank line that
 * leaves the caret inside an empty block. When the selection is in a code block already, its
 * fences are removed instead.
 */
export function toggleCodeBlock(value: string, start: number, end: number): Edit {
  const all = value.split("\n");
  const { from, to } = touchedLines(value, start, end);
  const first = value.slice(0, from).split("\n").length - 1;
  const last = first + value.slice(from, to).split("\n").length - 1;
  const block = codeBlocks(all).find((b) => b.start <= last && b.end >= first);
  if (!block) {
    const open = "```\n";
    const close = "\n```";
    const map = (pos: number) => (pos <= to ? pos + open.length : pos + open.length + close.length);
    return { value: value.slice(0, from) + open + value.slice(from, to) + close + value.slice(to), start: map(start), end: map(end) };
  }
  // Remove the opening fence line with its line break, and the closing one with the break before it.
  const lineStart = (i: number) => all.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0);
  const removed: [number, number][] = [[lineStart(block.start), lineStart(block.start) + all[block.start]!.length + 1]];
  if (block.closed) removed.push([lineStart(block.end) - 1, lineStart(block.end) + all[block.end]!.length]);
  const map = (pos: number) => pos - removed.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(pos, b) - a), 0);
  let next = value;
  for (const [a, b] of [...removed].reverse()) next = next.slice(0, a) + next.slice(Math.min(b, next.length));
  return { value: next, start: map(start), end: map(end) };
}

/**
 * Adds a horizontal rule (---) on its own line after the selection's last line, or in place of a
 * blank line the caret is on, and puts the caret on the line after it.
 */
export function insertRule(value: string, start: number, end: number): Edit {
  const { from, to } = touchedLines(value, start, end);
  if (from === to) {
    const text = to === value.length ? "---\n" : "---";
    const caret = from + 4;
    return { value: value.slice(0, from) + text + value.slice(to), start: caret, end: caret };
  }
  const atEnd = to === value.length;
  const text = atEnd ? "\n---\n" : "\n---";
  const caret = to + text.length + (atEnd ? 0 : 1);
  return { value: value.slice(0, to) + text + value.slice(to), start: caret, end: caret };
}

const MARKDOWN_LINK = /(?<!!)\[([^\]\n]+)\]\(([^)\s]*)\)/g;
const URL_TEXT = /^(https?:\/\/|www\.|mailto:)\S+$/i;
const LINK_TEXT = "link text";
const LINK_URL = "url";

/**
 * Turns the selection into a Markdown link and selects the part still to fill in: an address
 * becomes the link's address with placeholder text selected, other text becomes the link's text
 * with a placeholder address selected. A selection in or around a link already removes the link,
 * keeping its text.
 */
export function toggleLink(value: string, start: number, end: number): Edit {
  for (const m of value.matchAll(MARKDOWN_LINK)) {
    const a = m.index ?? 0;
    const b = a + m[0].length;
    if (start >= a && end <= b && !(start === end && (start === a || start === b))) {
      const label = m[1]!;
      return { value: value.slice(0, a) + label + value.slice(b), start: a, end: a + label.length };
    }
  }
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  if (URL_TEXT.test(selected)) {
    return { value: `${before}[${LINK_TEXT}](${selected})${after}`, start: start + 1, end: start + 1 + LINK_TEXT.length };
  }
  const label = selected === "" ? LINK_TEXT : selected;
  if (selected === "") return { value: `${before}[${label}](${LINK_URL})${after}`, start: start + 1, end: start + 1 + label.length };
  const urlAt = start + label.length + 3;
  return { value: `${before}[${label}](${LINK_URL})${after}`, start: urlAt, end: urlAt + LINK_URL.length };
}
