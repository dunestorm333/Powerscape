/**
 * A square (right-angled) elbow arrow marking a sub-task as belonging to the task above. Sub-task
 * rows draw it compact, scaled down, so their titles get the room.
 */
export function SubtaskArrow({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  return (
    <svg width={compact ? 12 : 16} height={compact ? 15 : 20} viewBox="0 0 16 20" fill="none" aria-hidden className={`shrink-0 text-zinc-500 ${className}`}>
      <path d="M3 0 V11 H13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" />
      <path d="M9.5 7.5 L13 11 L9.5 14.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}
