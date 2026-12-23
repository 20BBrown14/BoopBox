import type { TFunction } from "i18next";
import type { Mix } from "./api";

export function boxesText(t: TFunction<"mixes">, mix: Mix): string {
  if (mix.all_devices) return t("boxes.all");
  if (mix.device_count === 0) return t("boxes.none");
  return t("boxes.some", { count: mix.device_count });
}

export function playbackText(
  t: TFunction<"mixes">,
  mix: Pick<Mix, "play_order" | "play_type">,
): string {
  return t("playback", {
    order: t(`playOrder.${mix.play_order}`),
    type: t(`playType.${mix.play_type}`),
  });
}
