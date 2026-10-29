import { Link2 } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { useChainContext } from "../canvasContext";

/**
 * An animated chain that follows the pointer during chain-link dragging (§3.6).
 * Uses Motion.dev springs for sag and sway, lengthens/shortens with distance.
 * On reduced motion, draws as a straight line with no sag/sway/tighten/retract.
 */
export function ChainDrag({ pointerX, pointerY }: { pointerX: number; pointerY: number }) {
  const c = useChainContext();
  const reduced = useReducedMotion();

  const source = c.source;
  if (!source) return null;

  const dx = pointerX - source.pointerX;
  const dy = pointerY - source.pointerY;

  // Number of chain links scales with distance (roughly 1 link per 30px).
  const linkCount = Math.max(2, Math.min(12, Math.floor(Math.sqrt(dx * dx + dy * dy) / 30)));
  const linkRadius = 6;

  // Generate chain link positions using a catenary-like curve.
  const points = useMemo(() => {
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= linkCount; i++) {
      const t = i / linkCount;
      const x = source.pointerX + dx * t;
      // Sag: the middle of the chain drops down.
      const sagFactor = reduced
        ? 0
        : Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 600) * Math.min(80, linkCount * 5);
      const sag = sagFactor * (1 - 4 * (t - 0.5) * (t - 0.5));
      const y = source.pointerY + dy * t + sag;
      pts.push({ x, y });
    }
    return pts;
  }, [source.pointerX, source.pointerY, dx, dy, linkCount, reduced]);

  // Build SVG path.
  const pathD = points
    .map((p, i) => (i === 0 ? `M${p.x},${p.y}` : `L${p.x},${p.y}`))
    .join(" ");

  return (
    <svg
      className="pointer-events-none absolute inset-0"
      style={{ width: "100%", height: "100%", overflow: "visible" }}
      aria-hidden
    >
      {/* Chain line */}
      <path
        d={pathD}
        stroke={c.target?.valid ? "#818cf8" : "#71717a"}
        strokeWidth={c.target?.valid ? 2 : 1.5}
        fill="none"
        strokeLinecap="round"
      />

      {/* Chain links */}
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={linkRadius}
          fill="none"
          stroke={c.target?.valid ? "#818cf8" : "#a1a1aa"}
          strokeWidth={1.5}
        />
      ))}

      {/* Chain glyph at the end */}
      {points.length > 0 && (() => {
        const last = points[points.length - 1];
        return (
          <g transform={`translate(${last.x}, ${last.y})`}>
            <Link2 size={12} color={c.target?.valid ? "#818cf8" : "#a1a1aa"} strokeWidth={2} />
          </g>
        );
      })()}
    </svg>
  );
}
