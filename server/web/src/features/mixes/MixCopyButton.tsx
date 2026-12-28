import { ActionIcon, Button, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCopy } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { useMe } from "../auth/api";
import { useCan } from "../auth/can";
import { type Mix, useCopyMix } from "./api";

/**
 * Duplicate on your own mix, Copy on anyone else's. `allowed` is false
 * without `mixes.edit`, when nothing should show.
 */
function useCopyAction(mix: Mix, onCopied: (id: number) => void) {
  const { t } = useTranslation("mixes");
  const { t: tErrors } = useTranslation("errors");
  const can = useCan();
  const { data: me } = useMe();
  const copy = useCopyMix();
  const own = mix.owner.id === me?.id;

  const run = () => {
    copy.mutate(mix.id, {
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

  return {
    allowed: can("mixes.edit"),
    label: own ? t("copy.duplicate") : t("copy.copy"),
    pending: copy.isPending,
    run,
  };
}

/** In the drawer header. It copies the saved mix, so it waits for unsaved
 * changes to be saved. */
export function MixCopyButton({
  mix,
  dirty,
  onCopied,
}: {
  mix: Mix;
  dirty: boolean;
  onCopied: (id: number) => void;
}) {
  const { t } = useTranslation("mixes");
  const action = useCopyAction(mix, onCopied);
  if (!action.allowed) return null;

  return (
    <Tooltip label={t("copy.saveFirst")} disabled={!dirty}>
      {/* Disabled by data-disabled, not `disabled`, so it keeps its tooltip. */}
      <Button
        size="xs"
        variant="default"
        leftSection={<IconCopy size={14} />}
        loading={action.pending}
        data-disabled={dirty || undefined}
        aria-disabled={dirty || undefined}
        onClick={() => {
          if (!dirty) action.run();
        }}
      >
        {action.label}
      </Button>
    </Tooltip>
  );
}

/** On a list row. */
export function MixRowCopy({
  mix,
  onCopied,
}: {
  mix: Mix;
  onCopied: (id: number) => void;
}) {
  const { t } = useTranslation("mixes");
  const action = useCopyAction(mix, onCopied);
  if (!action.allowed) return null;

  return (
    <Tooltip label={action.label}>
      <ActionIcon
        variant="subtle"
        color="gray"
        aria-label={t("copy.rowLabel", {
          action: action.label,
          name: mix.name,
        })}
        loading={action.pending}
        onClick={action.run}
      >
        <IconCopy size={16} />
      </ActionIcon>
    </Tooltip>
  );
}
