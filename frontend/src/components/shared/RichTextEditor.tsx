import { Bold, IndentDecrease, IndentIncrease, Italic, Underline } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FocusEvent, type KeyboardEvent } from "react";
import { indentLines, toggleMark, type Mark } from "../../lib/richText";
import { ESC_LOCAL } from "./Menu";
import { RichText } from "./RichText";

const TOOLS: { mark: Mark; label: string; key: string; Icon: typeof Bold }[] = [
  { mark: "bold", label: "Bold", key: "b", Icon: Bold },
  { mark: "italic", label: "Italic", key: "i", Icon: Italic },
  { mark: "underline", label: "Underline", key: "u", Icon: Underline },
];

const INDENT_TOOLS: { outdent: boolean; label: string; shortcut: string; Icon: typeof Bold }[] = [
  { outdent: true, label: "Outdent", shortcut: "Shift+Tab", Icon: IndentDecrease },
  { outdent: false, label: "Indent", shortcut: "Tab", Icon: IndentIncrease },
];

/**
 * Shows the text formatted, and becomes a plain-text editor with bold, italic, underline and
 * indent buttons when clicked. It switches back to the formatted view when focus leaves it, or on
 * Esc, which focuses the formatted view. Ctrl or ⌘ with B, I or U wraps the selection from the
 * keyboard; Tab and Shift+Tab indent and outdent the selected lines, nesting list items. Links in
 * the formatted view open in a new window.
 *
 * With `onUploadImage`, pasting or dropping an image file uploads it — at the cursor while editing,
 * appended to the very bottom from the formatted view — with a dashed drop placeholder while a
 * drag is over the box. Upload failures go to `onUploadError`.
 */
export function RichTextEditor({
  label,
  value,
  onChange,
  maxLength,
  disabled = false,
  onUploadImage,
  onUploadError,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  disabled?: boolean;
  onUploadImage?: (file: File) => Promise<string>;
  onUploadError?: (error: unknown) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<[number, number] | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const focusPreview = useRef(false);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Leaving with Esc puts focus on the formatted view, so the keyboard carries on from the field.
  useLayoutEffect(() => {
    if (editing || !focusPreview.current) return;
    focusPreview.current = false;
    preview.current?.focus();
  });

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

  /** Indents or outdents the selected lines. The edit goes through the browser's own text
   * insertion where it can, so Ctrl+Z undoes it like typing; otherwise the value is set directly. */
  const indent = (outdent: boolean) => {
    const el = ref.current;
    if (!el) return;
    const next = indentLines(value, el.selectionStart, el.selectionEnd, outdent);
    if (!next || (maxLength !== undefined && next.value.length > maxLength)) return;
    el.focus();
    el.setSelectionRange(next.from, next.to);
    const inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, next.text);
    pending.current = [next.start, next.end];
    if (inserted && el.value === next.value) el.setSelectionRange(next.start, next.end);
    else onChange(next.value);
  };

  const finish = () => {
    focusPreview.current = true;
    setEditing(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Tab nests the line instead of leaving the box; Esc is the keyboard way out, then Tab moves on.
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      indent(e.shiftKey);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish();
      return;
    }
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
    if (!tool) return;
    e.preventDefault();
    apply(tool.mark);
  };

  /** Uploads each image and puts its markdown in the text: at the cursor while editing, or
   * appended to the very bottom from the formatted view. Tracks `latest` so a run of several
   * uploads in a row builds on the previous one, not on the same stale value. */
  const uploadFiles = async (files: File[], at: "cursor" | "end") => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!onUploadImage || images.length === 0) return;
    setUploading(true);
    let latest = value;
    try {
      for (const file of images) {
        const url = await onUploadImage(file);
        const snippet = `![${file.name}](${url})\n`;
        if (at === "end") {
          latest = (latest === "" || latest.endsWith("\n") ? latest : `${latest}\n`) + snippet;
        } else {
          const el = ref.current;
          const cursor = el && el.selectionStart !== null ? el.selectionStart : latest.length;
          latest = latest.slice(0, cursor) + snippet + latest.slice(cursor);
          pending.current = [cursor + snippet.length, cursor + snippet.length];
        }
        onChange(latest);
      }
    } catch (err) {
      onUploadError?.(err);
    } finally {
      setUploading(false);
    }
  };

  const dragStarts = (e: DragEvent) => {
    if (!onUploadImage || disabled || ![...e.dataTransfer.items].some((item) => item.kind === "file")) return false;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragOver(true);
    return true;
  };

  const onDragOver = (e: DragEvent) => void dragStarts(e);

  const onDragLeave = (e: DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
  };

  const onDrop = (e: DragEvent, at: "cursor" | "end") => {
    if (!dragStarts(e)) return;
    setDragOver(false);
    void uploadFiles([...e.dataTransfer.files], at);
  };

  const onPaste = (e: ClipboardEvent, at: "cursor" | "end") => {
    if (!onUploadImage || disabled || e.clipboardData.files.length === 0) return;
    e.preventDefault();
    void uploadFiles([...e.clipboardData.files], at);
  };

  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEditing(false);
  };

  return (
    <div className="block" onBlur={onBlur}>
      {/* A fixed-height row for the label and, while editing, the toolbar, so editing doesn't move the box. */}
      <div className="flex h-7 items-end justify-between gap-2">
        <span className="label min-w-0 truncate" title={label}>{label}</span>
        {uploading && <span className="mb-1 text-xs text-zinc-500">Uploading image…</span>}
        {editing && (
          <div className="mb-1 inline-flex shrink-0 items-center gap-0.5 rounded-md border border-zinc-700 bg-zinc-950/60 p-0.5" role="toolbar" aria-label="Formatting">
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
            <span aria-hidden className="mx-0.5 h-4 w-px bg-zinc-700" />
            {INDENT_TOOLS.map(({ outdent, label: toolLabel, shortcut, Icon }) => (
              <button
                key={toolLabel}
                type="button"
                aria-label={toolLabel}
                title={`${toolLabel} (${shortcut})`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => indent(outdent)}
                className="grid size-6 place-items-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <Icon size={14} aria-hidden />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="relative mt-1">
        {editing ? (
          <textarea
            ref={ref}
            {...ESC_LOCAL}
            aria-label={label}
            aria-keyshortcuts="Tab Shift+Tab Escape"
            className="input min-h-24 resize-none overflow-hidden"
            maxLength={maxLength}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(e) => onPaste(e, "cursor")}
            onDrop={(e) => onDrop(e, "cursor")}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
          />
        ) : (
          <div
            ref={preview}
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
            onPaste={(e) => onPaste(e, "end")}
            onDrop={(e) => onDrop(e, "end")}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            className={`input rich-preview min-h-24 break-words whitespace-pre-line ${disabled ? "" : "cursor-text focus-visible:border-indigo-400 focus-visible:outline-none"}`}
          >
            {value.trim() !== "" ? (
              <RichText text={value} />
            ) : (
              !disabled && <span className="text-zinc-500">Add a description…</span>
            )}
          </div>
        )}
        {dragOver && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-md border-2 border-dashed border-indigo-400 bg-indigo-500/10 text-xs font-medium text-indigo-200"
          >
            Drop image to upload
          </div>
        )}
      </div>
    </div>
  );
}
