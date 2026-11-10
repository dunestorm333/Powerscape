import { Bold, Italic, Underline } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { toggleMark, type Mark } from "../../lib/richText";
import { RichText } from "./RichText";

const TOOLS: { mark: Mark; label: string; key: string; Icon: typeof Bold }[] = [
  { mark: "bold", label: "Bold", key: "b", Icon: Bold },
  { mark: "italic", label: "Italic", key: "i", Icon: Italic },
  { mark: "underline", label: "Underline", key: "u", Icon: Underline },
];

/**
 * Shows the text formatted, and becomes a plain-text editor with bold, italic and underline buttons
 * when clicked. It switches back to the formatted view when focus leaves it. Ctrl or ⌘ with B, I or
 * U wraps the selection from the keyboard. Links in the formatted view open in a new window.
 */
export function RichTextEditor({
  label,
  value,
  onChange,
  maxLength,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<[number, number] | null>(null);
  const [editing, setEditing] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !pending.current) return;
    const [start, end] = pending.current;
    pending.current = null;
    el.focus();
    el.setSelectionRange(start, end);
  });

  // The box grows with its text, as the formatted view does, so the two are the same size.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  });

  const edit = () => {
    if (disabled || editing) return;
    pending.current = [value.length, value.length];
    setEditing(true);
  };

  const apply = (mark: Mark) => {
    const el = ref.current;
    if (!el) return;
    const next = toggleMark(value, el.selectionStart, el.selectionEnd, mark);
    pending.current = [next.start, next.end];
    onChange(next.value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
    if (!tool) return;
    e.preventDefault();
    apply(tool.mark);
  };

  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEditing(false);
  };

  return (
    <div className="block" onBlur={onBlur}>
      {/* A fixed-height row for the label and, while editing, the toolbar, so editing doesn't move the box. */}
      <div className="flex h-7 items-end justify-between gap-2">
        <span className="label">{label}</span>
        {editing && (
          <div className="mb-1 inline-flex items-center gap-0.5 rounded-md border border-zinc-700 bg-zinc-950/60 p-0.5" role="toolbar" aria-label="Formatting">
            {TOOLS.map(({ mark, label: toolLabel, key, Icon }) => (
              <button
                key={mark}
                type="button"
                aria-label={toolLabel}
                title={`${toolLabel} (Ctrl+${key.toUpperCase()})`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => apply(mark)}
                className="grid size-6 place-items-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <Icon size={14} aria-hidden />
              </button>
            ))}
          </div>
        )}
      </div>
      {editing ? (
        <>
          <textarea
            ref={ref}
            aria-label={label}
            className="input mt-1 min-h-24 resize-none overflow-hidden"
            maxLength={maxLength}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </>
      ) : (
        <div
          role={disabled ? undefined : "button"}
          tabIndex={disabled ? undefined : 0}
          aria-label={disabled ? undefined : `Edit ${label.toLowerCase()}`}
          onClick={edit}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              edit();
            }
          }}
          className={`input mt-1 min-h-24 break-words whitespace-pre-line ${disabled ? "" : "cursor-text focus-visible:border-indigo-400 focus-visible:outline-none"}`}
        >
          {value.trim() !== "" ? (
            <RichText text={value} />
          ) : (
            !disabled && <span className="text-zinc-500">Add a description…</span>
          )}
        </div>
      )}
    </div>
  );
}
