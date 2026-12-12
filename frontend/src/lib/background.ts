import type { MeDTO } from "@powerscape/shared";

/** The background to show behind the app: the user's image, unless they have switched it off. */
export function shownBackground(me: Pick<MeDTO, "backgroundUrl" | "backgroundEnabled">): string | null {
  return me.backgroundEnabled ? me.backgroundUrl : null;
}
