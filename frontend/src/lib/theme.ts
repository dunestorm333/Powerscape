import { useQuery } from "@tanstack/react-query";
import type { ThemePreference } from "@powerscape/shared";
import { useEffect } from "react";
import { meQuery } from "../queries/useAuth";

/**
 * The signed-in user's preference is stored on their account. It is also cached in this
 * browser so the inline script in index.html can paint the right theme before the app
 * loads, and so the sign-in page uses the last preference seen on this device.
 */
const STORAGE_KEY = "powerscape-theme";
const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function storedPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch {
    // Storage can be unavailable (private mode, blocked site data).
  }
  return "system";
}

export function resolveTheme(preference: ThemePreference): "light" | "dark" {
  if (preference !== "system") return preference;
  return window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark";
}

export function applyTheme(preference: ThemePreference): void {
  document.documentElement.dataset.theme = resolveTheme(preference);
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Not fatal: the account still holds the preference.
  }
}

/** Keeps the page theme in sync with the current user's preference and, for "system", the device. */
export function useThemeSync(): void {
  const { data: me } = useQuery(meQuery);
  const preference = me?.themePreference ?? storedPreference();

  useEffect(() => {
    applyTheme(preference);
    if (preference !== "system") return;
    const media = window.matchMedia(LIGHT_QUERY);
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [preference]);
}
