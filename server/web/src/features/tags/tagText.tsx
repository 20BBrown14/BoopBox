import { Badge, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { Device } from "../devices/api";
import type { Tag } from "./api";

/** Names for the boxes the user can see; any other id as itself. */
export function boxName(devices: readonly Device[], id: string): string {
  const device = devices.find((d) => d.id === id);
  return device?.friendly_name ?? id;
}

/** The mapping's name, or why the tag has none. */
export function TagMapping({ tag }: { tag: Tag }) {
  const { t } = useTranslation("tags");
  if (tag.mapping) return <span>{tag.mapping.name}</span>;
  return tag.slug_valid ? (
    <Badge color="yellow" variant="light">
      {t("status.unmapped")}
    </Badge>
  ) : (
    <Badge color="gray" variant="light">
      {t("status.invalid")}
    </Badge>
  );
}

/** Slugs come from tags, so they're only ever shown as text. */
export function SlugText({ slug }: { slug: string }) {
  const { t } = useTranslation("tags");
  if (slug === "") {
    return (
      <Text span={true} c="dimmed">
        {t("emptySlug")}
      </Text>
    );
  }
  return (
    <Text span={true} ff="monospace" style={{ wordBreak: "break-all" }}>
      {slug}
    </Text>
  );
}
