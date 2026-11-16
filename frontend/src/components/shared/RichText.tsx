import { Link } from "lucide-react";
import { animate, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { parseBlocks, type RichNode } from "../../lib/richText";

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
 * Text with a small gap after each line the user typed (Phase 6.22), so separate lines read as
 * separate paragraphs. Each line break becomes an empty block a third of a line tall: it ends the
 * line and adds the gap, while a line that only wraps keeps its normal line height. Used by
 * descriptions and comments; code blocks and checklist rows don't go through it.
 */
export function withLineGaps(text: string): ReactNode {
  if (!text.includes("\n")) return text;
  return text.split("\n").flatMap((line, i) => (i === 0 ? [line] : [<span key={i} aria-hidden data-line-gap className="block h-[0.35em]" />, line]));
}

function renderNodes(nodes: RichNode[]) {
  return nodes.map((node, i) => {
    if (node.kind === "text") return <span key={i}>{withLineGaps(node.text)}</span>;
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
    return (
      <span key={i} className="underline underline-offset-2">
        {renderNodes(node.children)}
      </span>
    );
  });
}

// Headers keep the description's size: # is the largest, ## smaller, and deeper levels are plain bold.
const HEADINGS: Record<number, { tag: "h2" | "h3" | "h4"; className: string }> = {
  1: { tag: "h2", className: "text-base font-semibold" },
  2: { tag: "h3", className: "text-sm font-semibold" },
};
const DEEP_HEADING = { tag: "h4", className: "font-semibold" } as const;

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

/** A task description with its headers, lists, checkboxes, code, bold, italic and underline, and its links, which open in a new window. */
export function RichText({ text }: { text: string }) {
  return (
    <div className="space-y-1">
      {parseBlocks(text).map((block, i) => {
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
        if (block.kind === "tasks")
          return (
            <ul key={i} className="space-y-0.5">
              {block.items.map((item) => (
                <li key={i} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    disabled
                    readOnly
                    aria-label={textOf(item.children)}
                    className="mt-0.5 size-3.5 shrink-0 accent-indigo-500"
                  />
                  <span className={item.checked ? "text-zinc-500 line-through" : undefined}>{renderNodes(item.children)}</span>
                </li>
              ))}
            </ul>
          );
        if (block.kind === "list")
          return (
            <ul key={i} className="list-disc space-y-0.5 pl-4">
              {block.items.map((item, j) => (
                <li key={j}>{renderNodes(item)}</li>
              ))}
            </ul>
          );
        return (
          <p key={i} className="whitespace-pre-line">
            {renderNodes(block.children)}
          </p>
        );
      })}
    </div>
  );
}
