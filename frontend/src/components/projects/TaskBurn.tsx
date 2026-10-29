import { motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

const LIFETIME = 2.1;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A tongue of flame: a teardrop with a hot core, drawn pointing up in a 20 × 30 box. */
function Flame({ w, h, delay, dur }: { w: number; h: number; delay: number; dur: number }) {
  return (
    <motion.svg
      viewBox="0 0 20 30"
      width={w}
      height={h}
      className="absolute bottom-0 -translate-x-1/2 overflow-visible"
      style={{ transformOrigin: "50% 100%", mixBlendMode: "screen" }}
      initial={{ scaleY: 0, scaleX: 0.6, opacity: 0 }}
      animate={{ scaleY: [0, 1, 0.8, 1.15, 0.6, 0], scaleX: [0.6, 1, 0.85, 1, 0.8, 0.4], opacity: [0, 1, 1, 1, 0.8, 0] }}
      transition={{ duration: dur, delay, ease: "easeInOut", times: [0, 0.15, 0.4, 0.6, 0.85, 1] }}
      aria-hidden
    >
      <path d="M10 0 C12 8 20 12 20 21 A10 9 0 0 1 0 21 C0 14 6 12 7 5 C8 7 9 6 10 0Z" fill="#f97316" />
      <path d="M10 10 C12 15 16 17 16 22 A6 6 0 0 1 4 22 C4 18 8 16 10 10Z" fill="#fbbf24" />
      <path d="M10 17 C11 20 13 21 13 24 A3 3 0 0 1 7 24 C7 21 9 20 10 17Z" fill="#fef9c3" />
    </motion.svg>
  );
}

/**
 * A task dropped on Eliminate catching fire: a stand-in for its card chars and crumbles to ash
 * while flames lick up from its base and embers rise, and the Eliminate chip it landed on flares.
 * The real row is hidden meanwhile and deleted when this is done. Drawn above everything in screen coordinates; with reduced motion
 * there is no effect at all.
 */
export function TaskBurn({ card, chipEl, onDone }: { card: Rect; chipEl: Element; onDone: () => void }) {
  const reduced = useReducedMotion() ?? false;
  // The chip moves when the drop ends (the bar settles back to its resting size), so measure it once settled.
  const [chip, setChip] = useState<Rect | null>(null);
  useLayoutEffect(() => setChip(chipEl.getBoundingClientRect()), [chipEl]);
  useEffect(() => {
    if (reduced) return onDone();
    const t = setTimeout(onDone, LIFETIME * 1000 + 100);
    return () => clearTimeout(t);
  }, [reduced, onDone]);

  // Flames ring the card: base points on its edges, drawn behind it so they only show around it.
  const flames = useMemo(() => {
    const { width: w, height: h } = card;
    const along = (len: number, gap: number) => Math.max(2, Math.round(len / gap));
    const out: { x: number; y: number; h: number; delay: number; dur: number }[] = [];
    const add = (x: number, y: number, size: number) =>
      out.push({ x, y, h: size * (0.75 + Math.random() * 0.5), delay: Math.random() * 0.4, dur: 0.9 + Math.random() * 0.5 });
    for (let i = 0, n = along(w, 26); i < n; i++) add(((i + 0.5) / n) * w, 8, 52); // top edge
    for (let i = 0, n = along(w, 26); i < n; i++) add(((i + 0.5) / n) * w, h + 16, 46); // bottom edge
    for (let i = 0, n = along(h, 30); i < n; i++) {
      add(-2, ((i + 1) / n) * h, 48); // left edge
      add(w + 2, ((i + 1) / n) * h, 48); // right edge
    }
    return out;
  }, [card]);
  // Flecks of ash let go as the crumble passes: the top of the card goes first.
  const ash = useMemo(
    () =>
      Array.from({ length: 28 }, () => {
        const y = Math.random() * card.height;
        return {
          x: Math.random() * card.width,
          y,
          size: 3 + Math.random() * 4,
          delay: 0.9 + (y / Math.max(1, card.height)) * 0.9 * 0.9 * 0.5 + Math.random() * 0.3,
          fall: 20 + Math.random() * 50 + (card.height - y) * 0.2,
          drift: (Math.random() - 0.5) * 40,
          spin: (Math.random() - 0.5) * 240,
        };
      }),
    [card.width, card.height],
  );
  const embers = useMemo(
    () =>
      Array.from({ length: 16 }, () => ({
        x: Math.random() * card.width,
        rise: 50 + Math.random() * 90,
        drift: (Math.random() - 0.5) * 50,
        delay: Math.random() * 0.8,
        size: 2 + Math.random() * 2.5,
      })),
    [card.width],
  );

  if (reduced || !chip) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[60]" aria-hidden>
      <div className="absolute" style={{ left: card.left, top: card.top, width: card.width, height: card.height }}>
        <div className="absolute inset-0">
          {flames.map((f, i) => (
            <div key={i} className="absolute" style={{ left: f.x, top: f.y }}>
              <Flame w={f.h * 0.6} h={f.h} delay={f.delay} dur={f.dur} />
            </div>
          ))}
        </div>
        <motion.div
          className="absolute inset-0 rounded-lg"
          style={{ boxShadow: "0 0 22px 6px rgb(249 115 22 / 0.75)" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 1, 0] }}
          transition={{ duration: LIFETIME, times: [0, 0.25, 0.7, 1] }}
        />
        {/* The card itself: stands in for the hidden row, scorches from the bottom up, then crumbles
            from the top down to ash. */}
        <motion.div
          className="absolute inset-0 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-800"
          initial={{ opacity: 1 }}
          animate={{ opacity: [1, 1, 0] }}
          transition={{ duration: LIFETIME, times: [0, 0.18, 0.3] }}
        />
        <motion.div
          className="absolute inset-0 overflow-hidden rounded-lg"
          initial={{ opacity: 0, clipPath: "inset(0% 0% 0% 0%)" }}
          animate={{
            opacity: [0, 1, 1, 0.9],
            clipPath: ["inset(0% 0% 0% 0%)", "inset(0% 0% 0% 0%)", "inset(0% 0% 0% 0%)", "inset(100% 0% 0% 0%)"],
          }}
          transition={{ duration: LIFETIME, times: [0, 0.25, 0.55, 1], ease: "easeIn" }}
          style={{
            background: "linear-gradient(to top, #fb923c 0%, #7c2d12 18%, #1c1917 55%, #292524 100%)",
          }}
        />
        {ash.map((a, i) => (
          <motion.span
            key={`a${i}`}
            className="absolute bg-stone-500"
            style={{ left: a.x, top: a.y, width: a.size, height: a.size * 0.7, borderRadius: 1 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.9, 0], y: a.fall, x: a.drift, rotate: a.spin }}
            transition={{ duration: 0.9, delay: a.delay, ease: "easeIn", times: [0, 0.2, 1] }}
          />
        ))}
        {embers.map((e, i) => (
          <motion.span
            key={i}
            className="absolute rounded-full bg-amber-300"
            style={{ left: e.x, bottom: 0, width: e.size, height: e.size, boxShadow: "0 0 6px 1px #f97316" }}
            initial={{ opacity: 0, y: 0, x: 0 }}
            animate={{ opacity: [0, 1, 0], y: -e.rise - card.height * 0.4, x: e.drift }}
            transition={{ duration: 1.1, delay: e.delay, ease: "easeOut" }}
          />
        ))}
      </div>
      {/* The chip it landed on flares. */}
      <div className="absolute" style={{ left: chip.left, top: chip.top, width: chip.width, height: chip.height }}>
        <motion.div
          className="absolute -inset-1 rounded-lg"
          style={{ boxShadow: "0 0 18px 4px #f97316, inset 0 0 10px #fbbf24" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 0.6, 1, 0] }}
          transition={{ duration: LIFETIME, ease: "easeInOut" }}
        />
        <div className="absolute inset-x-0 bottom-1/2">
          {[0.2, 0.5, 0.8].map((x, i) => (
            <div key={x} className="absolute bottom-0" style={{ left: `${x * 100}%` }}>
              <Flame w={22} h={36 + i * 6} delay={0.25 + i * 0.1} dur={1.2} />
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
