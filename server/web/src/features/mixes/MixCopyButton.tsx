import { Button, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCopy } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { useMe } from "../auth/api";
import { useCan } from "../auth/can";
import { type MixDetail, useCopyMix } from "./api";

/**
 * Duplicate on your own mix, Copy on anyone else's. It copies the saved mix,
 * so it waits for unsaved changes to be saved.
 */
export function MixCopyButton({
  mix,
  dirty,
  onCopied,
}: {
  mix: MixDetail;
  dirty: boolean;
  onCopied: (id: number) => void;
}) {
  const { t } = useTranslation("mixes");
  const { t: tErrors } = useTranslation("errors");
  const can = useCan();
  const { data: me } = useMe();
  const copy = useCopyMix(mix.id);
  if (!can("mixes.edit")) return null;
  const own = mix.owner.id === me?.id;

  const run = () => {
    copy.mutate(undefined, {
      onSuccess: (created) => {
        notifications.show({
          color: "green",
          message: own ? t("copy.duplicated") : t("copy.copied"),
        });
        onCopied(created.id);
      },
      onError: (error) =>
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        }),
    });
  };

  return (
    <Tooltip label={t("copy.saveFirst")} disabled={!dirty}>
      {/* Disabled by data-disabled, not `disabled`, so it keeps its tooltip. */}
      <Button
        size="xs"
        variant="default"
        leftSection={<IconCopy size={14} />}
        loading={copy.isPending}
        data-disabled={dirty || undefined}
        aria-disabled={dirty || undefined}
        onClick={() => {
          if (!dirty) run();
        }}
      >
        {own ? t("copy.duplicate") : t("copy.copy")}
      </Button>
    </Tooltip>
  );
}
