import { useState } from "react";
import { useBranding } from "../../queries/useAppConfig";

const SIZES = {
  header: { square: "size-9", custom: "h-9 max-w-36" },
  auth: { square: "size-18", custom: "h-18 max-w-56" },
} as const;

/**
 * The app's logo, in two versions: one for dark backgrounds and one for light ones (index.css
 * shows the right one). Without a custom logo it is the Powerscape icon, white or black outlines.
 * A custom logo keeps its own proportions; with no light version it is used on both. An image that
 * fails to load (a logo replaced since this browser cached its URL) falls back to the default.
 */
export function AppLogo({ size }: { size: keyof typeof SIZES }) {
  const branding = useBranding();
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const usable = (url: string | null) => (url && !broken.has(url) ? url : null);
  const onDark = usable(branding.logoUrl);
  const onLight = usable(branding.logoLightUrl) ?? onDark;
  const fail = (url: string | null) => () => url && setBroken((s) => new Set(s).add(url));
  const sizes = SIZES[size];
  return (
    <>
      <img
        src={onDark ?? "/app-icon.png"}
        alt=""
        data-app-icon="on-dark"
        onError={fail(onDark)}
        className={`shrink-0 ${onDark ? `${sizes.custom} w-auto object-contain` : sizes.square}`}
      />
      <img
        src={onLight ?? "/app-icon-light.png"}
        alt=""
        data-app-icon="on-light"
        onError={fail(onLight)}
        className={`shrink-0 ${onLight ? `${sizes.custom} w-auto object-contain` : sizes.square}`}
      />
    </>
  );
}
