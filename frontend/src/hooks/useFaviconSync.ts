import { useEffect } from "react";
import { useBranding } from "../queries/useAppConfig";

/** The favicon links index.html declares. */
const ICON_LINKS = 'link[rel="icon"], link[rel="apple-touch-icon"]';

/**
 * Points the browser tab's icons at the custom logo, and back at the Powerscape icons when it is
 * removed. Each link keeps its original address in `data-default-href`, set here (or by
 * index.html's early script) the first time it is changed.
 */
export function applyFavicon(logoUrl: string | null): void {
  for (const link of document.querySelectorAll<HTMLLinkElement>(ICON_LINKS)) {
    if (link.dataset.defaultHref === undefined) {
      link.dataset.defaultHref = link.getAttribute("href") ?? "";
      link.dataset.defaultType = link.getAttribute("type") ?? "";
    }
    const href = logoUrl ?? link.dataset.defaultHref;
    if (link.getAttribute("href") !== href) link.setAttribute("href", href);
    // The browser reads the type from the file itself; a stale "image/png" would make it skip an SVG.
    if (logoUrl || !link.dataset.defaultType) link.removeAttribute("type");
    else link.setAttribute("type", link.dataset.defaultType);
  }
}

/** Keeps the favicon on the custom logo. Used once, at the root. */
export function useFaviconSync(): void {
  const { logoUrl } = useBranding();
  useEffect(() => applyFavicon(logoUrl), [logoUrl]);
}
