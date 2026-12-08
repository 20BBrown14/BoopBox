import type { TFunction } from "i18next";
import type { Mapping } from "./api";

export function boxesText(t: TFunction<"mappings">, mapping: Mapping): string {
  if (mapping.all_devices) return t("boxes.all");
  if (mapping.device_count === 0) return t("boxes.none");
  return t("boxes.some", { count: mapping.device_count });
}

export function playbackText(
  t: TFunction<"mappings">,
  mapping: Pick<Mapping, "play_order" | "play_type">,
): string {
  return t("playback", {
    order: t(`playOrder.${mapping.play_order}`),
    type: t(`playType.${mapping.play_type}`),
  });
}
