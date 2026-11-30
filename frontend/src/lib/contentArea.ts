import { useLayoutEffect, useState } from "react";

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The window below the app's header and right of the sidebar: where pages show, and what the
 * project focus view and the Pinned fly-in cover (the header and sidebar stay visible and usable).
 */
export function contentRect(): Rect {
  const headerBottom = document.querySelector("[data-app-header]")?.getBoundingClientRect().bottom ?? 0;
  const top = Math.max(0, headerBottom);
  const left = Math.max(0, document.querySelector("[data-app-sidebar]")?.getBoundingClientRect().right ?? 0);
  return { left, top, width: window.innerWidth - left, height: window.innerHeight - top };
}

/** `contentRect`, measured again when the window, the header or the sidebar (collapsing) changes size. */
export function useContentRect(): Rect {
  const [rect, setRect] = useState(contentRect);
  useLayoutEffect(() => {
    const onResize = () => setRect(contentRect());
    onResize();
    window.addEventListener("resize", onResize);
    const observer = new ResizeObserver(onResize);
    for (const el of document.querySelectorAll("[data-app-header], [data-app-sidebar]")) observer.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      observer.disconnect();
    };
  }, []);
  return rect;
}
