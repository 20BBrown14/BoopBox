import { Button, Center, Loader, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { BottomPanel } from "../../components/BottomPanel";
import { useMix } from "./api";
import { HealthBadges } from "./HealthBadges";
import { MixEditor } from "./MixEditor";

/**
 * `mixId` is the mix asked for, or null for none. The last one shown
 * stays rendered while the panel slides away. `onClose` is the page's guarded
 * close: it asks first while `onDirtyChange` last reported true.
 */
export function MixPanel({
  mixId,
  onClose,
  onDirtyChange,
}: {
  mixId: number | null;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [shownId, setShownId] = useState(mixId);
  if (mixId !== null && mixId !== shownId) setShownId(mixId);
  if (shownId === null) return null;
  return (
    <LoadedMixPanel
      mixId={shownId}
      requested={mixId !== null}
      onClose={onClose}
      onDirtyChange={onDirtyChange}
    />
  );
}

/** Opens once the mix has loaded, as `SourcePanel` does. */
function LoadedMixPanel({
  mixId,
  requested,
  onClose,
  onDirtyChange,
}: {
  mixId: number;
  requested: boolean;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation("mixes");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const mix = useMix(mixId);
  // Bumped to rebuild the draft from the server copy: after Save and Reload.
  const [version, setVersion] = useState(0);
  const missing = mix.error instanceof ApiError && mix.error.status === 404;
  const ready = mix.data !== undefined || (mix.isError && !missing);

  const [opened, setOpened] = useState(false);
  const shouldOpen = requested && !missing && (opened || ready);
  if (shouldOpen !== opened) setOpened(shouldOpen);

  useEffect(() => {
    if (requested && missing) onClose();
  }, [requested, missing, onClose]);

  const reload = () => {
    void mix.refetch().then(() => setVersion((v) => v + 1));
  };

  let body;
  if (mix.data) {
    body = (
      <MixEditor
        key={`${mix.data.id}:${version}`}
        mix={mix.data}
        onDirtyChange={onDirtyChange}
        onSaved={() => setVersion((v) => v + 1)}
        onReload={reload}
        onGone={onClose}
      />
    );
  } else if (mix.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, mix.error)}</Text>
        <Button onClick={() => void mix.refetch()}>{tCommon("retry")}</Button>
      </Stack>
    );
  } else {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }

  return (
    <BottomPanel
      opened={opened}
      onClose={onClose}
      title={mix.data?.name ?? t("detail.title")}
      badges={mix.data && <HealthBadges mix={mix.data} />}
    >
      {body}
    </BottomPanel>
  );
}
