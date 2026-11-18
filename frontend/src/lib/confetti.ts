/*
 * A confetti burst for completing a phase: ribbons and dots rain from the top edge of the screen,
 * over whatever the user is looking at (the canvas or the task sheet). It is a single throwaway
 * canvas on top of everything, pointer-transparent, so it never blocks a click, and it removes
 * itself once the last piece falls. With reduced motion it doesn't play at all. No React, so it
 * can be triggered from any write path with one call.
 */

import { PROJECT_COLORS } from "./animations";

/** How long a piece can take to fall out of view before it is dropped regardless. */
const MAX_AGE_S = 8;
const MAX_PARTICLES = 500;
const GRAVITY = 900;

export interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Width and height of a ribbon (a dot's diameter is `w`). */
  w: number;
  h: number;
  rot: number;
  spin: number;
  color: string;
  kind: "ribbon" | "dot";
  age: number;
  /** Phase and speed of the side-to-side flutter, so ribbons look like they are falling. */
  phase: number;
  sway: number;
  swaySpeed: number;
}

/** True unless the user asked the system for reduced motion (or there is no DOM to animate in). */
export function shouldCelebrate(mql?: { matches: boolean }): boolean {
  if (mql) return !mql.matches;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** How many pieces a burst of the given width gets: enough to read across a desktop, fewer on a phone. */
export function burstSize(width: number): number {
  return Math.round(Math.max(90, Math.min(220, width / 8)));
}

/**
 * Pieces for one burst, spread across the top edge and already moving down. `rand` is injectable
 * so tests can make the burst deterministic. Every piece takes `color` when given, else a colour
 * from the shared palette.
 */
export function makeParticles(width: number, height: number, count: number, rand: () => number = Math.random, color?: string): ConfettiParticle[] {
  const scale = width < 640 ? 0.7 : 1;
  return Array.from({ length: count }, () => {
    const w = 7 + rand() * 7;
    return {
      x: rand() * width,
      y: -20 - rand() * Math.min(120, height * 0.15),
      vx: (rand() - 0.5) * 240 * scale,
      vy: (140 + rand() * 220) * scale,
      w,
      h: w * (0.5 + rand() * 1.2),
      rot: rand() * Math.PI * 2,
      spin: (rand() - 0.5) * 14,
      color: color ?? PROJECT_COLORS[Math.floor(rand() * PROJECT_COLORS.length)] ?? PROJECT_COLORS[0]!,
      kind: rand() < 0.75 ? "ribbon" : "dot",
      age: 0,
      phase: rand() * Math.PI * 2,
      sway: (20 + rand() * 60) * scale,
      swaySpeed: 2 + rand() * 4,
    };
  });
}

/** Moves one piece by `dt` seconds (mutating it) and returns whether it is still on screen. */
export function advanceParticle(p: ConfettiParticle, dt: number, width: number, height: number): boolean {
  p.age += dt;
  p.vy += GRAVITY * dt;
  p.x += (p.vx + Math.sin(p.age * p.swaySpeed + p.phase) * p.sway) * dt;
  p.y += p.vy * dt;
  p.rot += p.spin * dt;
  return p.age < MAX_AGE_S && p.y < height + p.h * 2 && p.x > -p.w * 4 && p.x < width + p.w * 4;
}

interface Burst {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  particles: ConfettiParticle[];
  raf: number;
  last: number;
  dpr: number;
}

let active: Burst | null = null;

function sizeCanvas(burst: Burst): void {
  const dpr = window.devicePixelRatio || 1;
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (burst.canvas.width === Math.round(width * dpr) && burst.canvas.height === Math.round(height * dpr) && burst.dpr === dpr) return;
  burst.dpr = dpr;
  burst.canvas.width = Math.round(width * dpr);
  burst.canvas.height = Math.round(height * dpr);
  burst.canvas.style.width = `${width}px`;
  burst.canvas.style.height = `${height}px`;
  burst.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function draw(ctx: CanvasRenderingContext2D, p: ConfettiParticle, height: number): void {
  // Fade out just before the bottom edge so pieces don't seem to vanish abruptly.
  const alpha = Math.min(1, Math.max(0, (height + 40 - p.y) / 80));
  ctx.globalAlpha = alpha;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rot);
  ctx.fillStyle = p.color;
  if (p.kind === "ribbon") ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
  else {
    ctx.beginPath();
    ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function stop(burst: Burst): void {
  if (burst.raf !== 0) cancelAnimationFrame(burst.raf);
  burst.canvas.remove();
  if (active === burst) active = null;
}

function frame(burst: Burst, now: number): void {
  if (active !== burst) return;
  const dt = Math.min(0.05, Math.max(0, (now - burst.last) / 1000));
  burst.last = now;
  sizeCanvas(burst);
  const width = window.innerWidth;
  const height = window.innerHeight;
  burst.ctx.clearRect(0, 0, width, height);
  burst.particles = burst.particles.filter((p) => advanceParticle(p, dt, width, height));
  for (const p of burst.particles) draw(burst.ctx, p, height);
  if (burst.particles.length === 0) {
    stop(burst);
    return;
  }
  burst.raf = requestAnimationFrame((t) => frame(burst, t));
}

/**
 * Plays a burst from the top of the screen. Safe to call from any completion path; it is a no-op
 * with reduced motion, and repeated calls join the burst already in flight. `color` (a project's
 * colour) tints the whole burst; without it the pieces take the shared palette.
 */
export function celebrate(count?: number, color?: string): void {
  if (!shouldCelebrate() || typeof document === "undefined" || !document.body) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pieces = Math.min(MAX_PARTICLES, count ?? burstSize(width));

  if (!active) {
    const canvas = document.createElement("canvas");
    canvas.dataset.confetti = "";
    canvas.setAttribute("aria-hidden", "true");
    // Above every surface (menus, dialogs and toasts stop at z-50) and never in the way of a click.
    canvas.style.cssText = "position:fixed;inset:0;z-index:60;pointer-events:none;";
    document.body.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.remove();
      return;
    }
    active = { canvas, ctx, particles: [], raf: 0, last: performance.now(), dpr: 0 };
    sizeCanvas(active);
  }

  active.particles.push(...makeParticles(width, height, pieces, Math.random, color));
  if (active.raf === 0) {
    active.last = performance.now();
    const burst = active;
    burst.raf = requestAnimationFrame((t) => frame(burst, t));
  }
}
