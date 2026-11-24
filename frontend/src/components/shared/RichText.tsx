import { Link } from "lucide-react";
import { animate, useReducedMotion } from "motion/react";
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { parseBlocks, type Block, type ListBlock, type ListItem, type RichNode } from "../../lib/richText";

function textOf(nodes: RichNode[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text" || node.kind === "link") return node.text;
      if (node.kind === "image") return node.alt;
      if (node.kind === "code") return node.text;
      return textOf(node.children);
    })
    .join("");
}

/**
 * Text with a small gap after each line the user typed, so separate lines read as
 * separate paragraphs. Each line break becomes an empty block a third of a line tall: it ends the
 * line and adds the gap, while a line that only wraps keeps its normal line height. Used by
 * descriptions and comments; code blocks and checklist rows don't go through it.
 */
export function withLineGaps(text: string): ReactNode {
  if (!text.includes("\n")) return text;
  return text.split("\n").flatMap((line, i) => (i === 0 ? [line] : [<span key={i} aria-hidden data-line-gap className="block h-[0.35em]" />, line]));
}

/** How plain runs of text are drawn: line gaps by default; comments also turn their tokens into chips. */
const TextRenderer = createContext<(text: string) => ReactNode>(withLineGaps);

function TextRun({ text }: { text: string }) {
  return <span>{useContext(TextRenderer)(text)}</span>;
}

function renderNodes(nodes: RichNode[]) {
  return nodes.map((node, i) => {
    if (node.kind === "text") return <TextRun key={i} text={node.text} />;
    if (node.kind === "link")
      return (
        <a
          key={i}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex min-w-0 max-w-full items-baseline gap-1 overflow-hidden rounded-md border border-zinc-700 px-1.5 py-0.5 align-middle text-xs text-indigo-300 hover:border-indigo-400 hover:text-indigo-200"
        >
          <Link size={11} className="shrink-0 self-center" aria-hidden />
          <span className="break-all">{node.text}</span>
        </a>
      );
    if (node.kind === "code")
      return (
        <code key={i} className="rounded bg-zinc-800 px-1 font-mono text-[0.9em] text-zinc-200">
          {node.text}
        </code>
      );
    if (node.kind === "image") return <PreviewImage key={i} src={node.src} alt={node.alt} />;
    if (node.kind === "bold") return <strong key={i}>{renderNodes(node.children)}</strong>;
    if (node.kind === "italic") return <em key={i}>{renderNodes(node.children)}</em>;
    if (node.kind === "strike") return <s key={i}>{renderNodes(node.children)}</s>;
    return (
      <span key={i} className="underline underline-offset-2">
        {renderNodes(node.children)}
      </span>
    );
  });
}

// Headers are sized from the text around them, so they scale with a card's small print and the
// sheet's larger one: # is the largest, ## and ### step down, and deeper levels are bold in a
// quieter colour.
const HEADINGS: Record<number, { tag: "h2" | "h3" | "h4" | "h5"; className: string }> = {
  1: { tag: "h2", className: "text-[1.3em] leading-snug font-semibold" },
  2: { tag: "h3", className: "text-[1.15em] leading-snug font-semibold" },
  3: { tag: "h4", className: "font-semibold" },
};
const DEEP_HEADING = { tag: "h5", className: "font-semibold text-zinc-400" } as const;

const LIGHTBOX_SPRING = { type: "spring", stiffness: 260, damping: 30, mass: 0.9 } as const;

/** The transform that puts an element laid out at `to` over the rectangle `from`. */
function transformOnto(from: DOMRect, to: DOMRect) {
  return {
    x: from.left + from.width / 2 - (to.left + to.width / 2),
    y: from.top + from.height / 2 - (to.top + to.height / 2),
    scale: to.width === 0 ? 1 : from.width / to.width,
  };
}

/**
 * The enlarged picture: it grows out of the thumbnail it was clicked from and shrinks back into
 * it on close (a cross-fade instead when the user prefers reduced motion). `onClosed` runs once
 * the close animation has finished and the lightbox can be unmounted.
 */
function Lightbox({ src, thumb, onClosed }: { src: string; thumb: React.RefObject<HTMLImageElement | null>; onClosed: () => void }) {
  const reduced = useReducedMotion() ?? false;
  const backdrop = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const final = useRef<DOMRect | null>(null);
  const closing = useRef(false);

  useLayoutEffect(() => {
    const el = img.current;
    const back = backdrop.current;
    if (!el || !back) return;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      // The picture is laid out centred at its final size; measure that once, before any transform.
      final.current = el.getBoundingClientRect();
      void animate(back, { opacity: [0, 1] }, { duration: 0.2 });
      const from = thumb.current?.getBoundingClientRect();
      if (reduced || !from) {
        void animate(el, { opacity: [0, 1] }, { duration: 0.2 });
        return;
      }
      const t = transformOnto(from, final.current);
      void animate(el, { opacity: [1, 1], x: [t.x, 0], y: [t.y, 0], scale: [t.scale, 1] }, LIGHTBOX_SPRING);
    };
    if (el.complete && el.naturalWidth > 0) start();
    else el.addEventListener("load", start, { once: true });
    return () => el.removeEventListener("load", start);
  }, [reduced, thumb]);

  function close() {
    const el = img.current;
    const back = backdrop.current;
    if (closing.current || !el || !back) return;
    closing.current = true;
    const from = thumb.current?.getBoundingClientRect();
    void animate(back, { opacity: 0 }, { duration: 0.2 });
    if (reduced || !from || !final.current) {
      void animate(el, { opacity: 0 }, { duration: 0.2 }).then(onClosed);
      return;
    }
    const t = transformOnto(from, final.current);
    void animate(el, { x: t.x, y: t.y, scale: t.scale }, { ...LIGHTBOX_SPRING, stiffness: 320 }).then(onClosed);
  }

  return createPortal(
    <div
      ref={backdrop}
      role="dialog"
      aria-label="Image preview"
      data-image-lightbox
      style={{ opacity: 0 }}
      className="fixed inset-0 z-[60] grid place-items-center bg-zinc-950/85 p-8"
      onClick={(e) => {
        e.stopPropagation();
        close();
      }}
    >
      <img
        ref={img}
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        style={{ opacity: 0 }}
        onClick={(e) => {
          e.stopPropagation();
          close();
        }}
        className="max-h-full max-w-full cursor-zoom-out rounded-lg object-contain shadow-2xl"
      />
    </div>,
    document.body,
  );
}

/**
 * A description image: clicking it shows the picture large over the whole screen (ported to the
 * body, so no card or sheet clipping applies), growing out of the thumbnail. Clicking it again,
 * or the dark area behind, shrinks it back and closes.
 */
function PreviewImage({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);
  const thumb = useRef<HTMLImageElement>(null);

  return (
    <>
      <button
        type="button"
        aria-label="Show image full screen"
        title="Click to enlarge"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className="my-1 block max-w-full cursor-zoom-in"
      >
        {/* Stays visible under the dimmed backdrop while enlarged: hiding it left a gap in the text until the picture landed back. */}
        <img
          ref={thumb}
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="max-h-48 max-w-full rounded-md"
        />
      </button>
      {open && <Lightbox src={src} thumb={thumb} onClosed={() => setOpen(false)} />}
    </>
  );
}

// Each nesting level gets the next marker, cycling, as most Markdown viewers do.
const BULLET_MARKERS = ["list-[disc]", "list-[circle]", "list-[square]"];
const NUMBER_MARKERS = ["list-[decimal]", "list-[lower-alpha]", "list-[lower-roman]"];

/**
 * A bullet, numbered or checkbox list, with the lists nested under its items indented a step
 * further. Items are min-w-0 and break long words, so deep or long items wrap rather than overflow.
 */
function List({ list, depth }: { list: ListBlock; depth: number }) {
  const nested = (item: ListItem) => item.nested.map((child, k) => <List key={k} list={child} depth={depth + 1} />);
  const spacing = `space-y-0.5 ${depth > 0 ? "mt-0.5" : ""}`;
  if (list.style === "tasks")
    return (
      <ul data-depth={depth} className={`${spacing} ${depth > 0 ? "pl-5" : ""}`}>
        {list.items.map((item, j) => (
          <li key={j} className="min-w-0 break-words">
            <div className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={item.checked}
                disabled
                readOnly
                aria-label={textOf(item.children)}
                className="mt-0.5 size-3.5 shrink-0 accent-indigo-500"
              />
              <span className={`min-w-0 break-words ${item.checked ? "text-zinc-500 line-through" : ""}`}>{renderNodes(item.children)}</span>
            </div>
            {nested(item)}
          </li>
        ))}
      </ul>
    );
  const ordered = list.style === "ordered";
  const markers = ordered ? NUMBER_MARKERS : BULLET_MARKERS;
  const className = `${markers[depth % markers.length]} ${spacing} ${ordered ? "pl-5" : "pl-4"}`;
  const items = list.items.map((item, j) => (
    <li key={j} className="min-w-0 break-words">
      {renderNodes(item.children)}
      {nested(item)}
    </li>
  ));
  return ordered ? (
    <ol data-depth={depth} start={list.start} className={className}>
      {items}
    </ol>
  ) : (
    <ul data-depth={depth} className={className}>
      {items}
    </ul>
  );
}

/**
 * A task description or comment with its headers, lists, checkboxes, code, quotes, rules, bold,
 * italic, underline and strikethrough, and its links, which open in a new window. `renderText`
 * draws the plain runs of text in place of the default (which keeps the gaps between lines).
 */
export function RichText({ text, renderText }: { text: string; renderText?: (text: string) => ReactNode }) {
  const blocks = <Blocks blocks={parseBlocks(text)} />;
  return renderText ? <TextRenderer.Provider value={renderText}>{blocks}</TextRenderer.Provider> : blocks;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <div className="space-y-1">
      {blocks.map((block, i) => {
        if (block.kind === "heading") {
          const { tag: Tag, className } = HEADINGS[block.level] ?? DEEP_HEADING;
          return (
            <Tag key={i} className={className}>
              {renderNodes(block.children)}
            </Tag>
          );
        }
        if (block.kind === "code")
          return (
            <pre key={i} className="overflow-x-auto rounded-md bg-zinc-950 p-2 font-mono text-xs leading-relaxed whitespace-pre text-zinc-200">
              <code>{block.text}</code>
            </pre>
          );
        if (block.kind === "list") return <List key={i} list={block} depth={0} />;
        if (block.kind === "quote")
          return (
            <blockquote key={i} className="min-w-0 border-l-2 border-zinc-600 pl-3 text-zinc-400">
              <Blocks blocks={block.children} />
            </blockquote>
          );
        if (block.kind === "rule") return <hr key={i} className="my-2 border-0 border-t border-zinc-700" />;
        return (
          <p key={i} className="whitespace-pre-line">
            {renderNodes(block.children)}
          </p>
        );
      })}
    </div>
  );
}
