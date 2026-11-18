import type { ThemePreference } from "@powerscape/shared";
import { Monitor, Moon, Sun } from "lucide-react";
import { errorMessage } from "../../api/client";
import { useMe, useUpdateProfile } from "../../queries/useAuth";
import { useUiStore } from "../../stores/uiStore";

/** Each theme setting, in the order a click cycles through them. "system" follows the device. */
const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Device", icon: Monitor },
];

/** The setting after this one: Light → Dark → Device → Light. */
export function nextTheme(current: ThemePreference): ThemePreference {
  const i = THEMES.findIndex((t) => t.value === current);
  return THEMES[(i + 1) % THEMES.length]!.value;
}

/**
 * The header's theme button, beside the user's badge. Its icon is the current setting; a click
 * saves the next one to the account and applies it at once (useUpdateProfile rolls it back if the
 * save fails).
 */
export function ThemeButton() {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const current = THEMES.find((t) => t.value === me.themePreference) ?? THEMES[2]!;
  const next = THEMES.find((t) => t.value === nextTheme(current.value))!;
  const label = `Theme: ${current.label}. Switch to ${next.label}`;
  const Icon = current.icon;
  return (
    <button
      type="button"
      data-theme-button={current.value}
      aria-label={label}
      title={label}
      onClick={() =>
        update.mutate(
          { themePreference: next.value },
          { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) },
        )
      }
      className="rounded p-1.5 opacity-70 hover:bg-black/10 hover:opacity-100"
    >
      <Icon size={15} aria-hidden />
    </button>
  );
}
