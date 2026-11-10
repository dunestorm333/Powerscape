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

function renderNodes(nodes: RichNode[]) {
  return nodes.map((node, i) => {
    if (node.kind === "text") return <span key={i}>{node.text}</span>;
    if (node.kind === "link")
      return (
        <a
          key={i}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-indigo-300 underline underline-offset-2 hover:text-indigo-200"
        >
          {node.text}
        </a>
      );
    if (node.kind === "code")
      return (
        <code key={i} className="rounded bg-zinc-800 px-1 font-mono text-[0.9em] text-zinc-200">
          {node.text}
        </code>
      );
    if (node.kind === "image")
      return <img key={i} src={node.src} alt={node.alt} loading="lazy" referrerPolicy="no-referrer" className="my-1 max-h-48 max-w-full rounded-md" />;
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
