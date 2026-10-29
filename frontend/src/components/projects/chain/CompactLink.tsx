import { Link2, Lock, LockOpen, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useState, type FocusEvent, type KeyboardEvent } from "react";
import type { PhaseDTO, PhaseDependencyDTO } from "@powerscape/shared";
import { Menu } from "../../shared/Menu";
import { useCanvas } from "../canvasContext";

/**
 * A compact link between two phase columns (§3.6).
 * Drawn as a hairline connector with a chain-link glyph at the midpoint.
 * Expands on hover/focus to show "B waits on A" and a remove option.
 * Keyboard-focusable in canvas order.
 */
export function CompactLink({
  dependency,
  sourcePhase,
  targetPhase,
}: {
  dependency: PhaseDependencyDTO;
  sourcePhase: PhaseDTO;
  targetPhase: PhaseDTO;
}) {
  const c = useCanvas();
  const reduced = useReducedMotion();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const sourceComplete = sourcePhase.progress.done === sourcePhase.progress.total && sourcePhase.progress.total > 0;

  // Compute link position from the column rects.
  const sourceCol = document.querySelector<HTMLElement>(`[data-phase-col="${sourcePhase.id}"]`);
  const targetCol = document.querySelector<HTMLElement>(`[data-phase-col="${targetPhase.id}"]`);

  if (!sourceCol || !targetCol) return null;

  const sourceRect = sourceCol.getBoundingClientRect();
  const targetRect = targetCol.getBoundingClientRect();

  // Skip if target is to the left (we only draw left→right).
  if (targetRect.left < sourceRect.right) return null;

  const startX = sourceRect.right;
  const startY = sourceRect.top + sourceRect.height / 2;
  const endX = targetRect.left;
  const endY = targetRect.top + targetRect.height / 2;

  // Midpoint for the glyph.
  const midX = (startX + endX) / 2;
  const midY = (startY + endY) / 2;

  // Route around columns: if phases are in different lanes (stacked vertically),
  // route the link around the columns rather than across task cards.
  // Simple approach: if the Y difference is large, route via the top.
  const yDiff = Math.abs(endY - startY);
  const routeTop = yDiff > 40;

  const pathD = routeTop
    ? `M${startX},${startY} L${startX},${startY - 16} L${endX},${endY - 16} L${endX},${endY}`
    : `M${startX},${startY} L${endX},${endY}`;

  const glyphY = routeTop ? startY - 16 + (endY - 16 - (startY - 16)) / 2 : midY;
  const glyphX = routeTop ? (startX + endX) / 2 : midX;

  const isWaiting = targetPhase.isBlocked;

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`Dependency: ${sourcePhase.name} → ${targetPhase.name}${isWaiting ? " (waiting)" : ""}`}
      onClick={() => {
        if (c.canEdit) {
          // Open a small menu to remove the link.
          // We dispatch a custom event that PhaseCanvas can handle.
          document.dispatchEvent(
            new CustomEvent("compact-link-action", {
              detail: { dependencyId: dependency.id, sourcePhase, targetPhase },
            }),
          );
        }
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          document.dispatchEvent(
            new CustomEvent("compact-link-action", {
              detail: { dependencyId: dependency.id, sourcePhase, targetPhase },
            }),
          );
        }
        if (e.key === "Escape") {
          setFocused(false);
        }
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Link line */}
      <motion.path
        d={pathD}
        stroke={isWaiting ? "#f59e0b" : "#6366f1"}
        strokeWidth={hovered || focused ? 2 : 1}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        animate={{
          strokeWidth: (hovered || focused) ? 2.5 : 1,
          stroke: (hovered || focused) ? (isWaiting ? "#fbbf24" : "#818cf8") : (isWaiting ? "#f59e0b" : "#6366f1"),
        }}
        transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 300, damping: 20 }}
      />

      {/* Chain-link glyph at midpoint */}
      <g transform={`translate(${glyphX}, ${glyphY})`}>
        <motion.g
          animate={{
            transform: (hovered || focused) ? "scale(1.5)" : "scale(1)",
          }}
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 300, damping: 20 }}
        >
          <Link2 size={12} color={isWaiting ? "#f59e0b" : "#6366f1"} strokeWidth={2} />
          {isWaiting && (
            <Lock size={8} color="#f59e0b" strokeWidth={2} x={-4} y={-4} />
          )}
        </motion.g>
      </g>

      {/* Hover tooltip */}
      {(hovered || focused) && (
        <g>
          {/* Remove button */}
          {c.canEdit && (
            <g
              transform={`translate(${glyphX + 14}, ${glyphY - 8})`}
              onClick={(e) => {
                e.stopPropagation();
                document.dispatchEvent(
                  new CustomEvent("compact-link-action", {
                    detail: { dependencyId: dependency.id, sourcePhase, targetPhase, action: "remove" },
                  }),
                );
              }}
              style={{ cursor: "pointer" }}
            >
              <circle r={8} fill="#27272a" stroke="#52525b" strokeWidth={1} />
              <X size={10} color="#a1a1aa" />
            </g>
          )}
        </g>
      )}
    </g>
  );
}
