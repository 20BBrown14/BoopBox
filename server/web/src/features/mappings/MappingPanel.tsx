import { Button, Center, Loader, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { BottomPanel } from "../../components/BottomPanel";
import { useMapping } from "./api";
import { HealthBadges } from "./HealthBadges";
import { MappingEditor } from "./MappingEditor";

/**
 * `mappingId` is the mapping asked for, or null for none. The last one shown
 * stays rendered while the panel slides away. `onClose` is the page's guarded
 * close: it asks first while `onDirtyChange` last reported true.
 */
export function MappingPanel({
  mappingId,
  onClose,
  onDirtyChange,
}: {
  mappingId: number | null;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [shownId, setShownId] = useState(mappingId);
  if (mappingId !== null && mappingId !== shownId) setShownId(mappingId);
  if (shownId === null) return null;
  return (
    <LoadedMappingPanel
      mappingId={shownId}
      requested={mappingId !== null}
      onClose={onClose}
      onDirtyChange={onDirtyChange}
    />
  );
}

/** Opens once the mapping has loaded, as `SourcePanel` does. */
function LoadedMappingPanel({
  mappingId,
  requested,
  onClose,
  onDirtyChange,
}: {
  mappingId: number;
  requested: boolean;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const mapping = useMapping(mappingId);
  // Bumped to rebuild the draft from the server copy: after Save and Reload.
  const [version, setVersion] = useState(0);
  const missing =
    mapping.error instanceof ApiError && mapping.error.status === 404;
  const ready = mapping.data !== undefined || (mapping.isError && !missing);

  const [opened, setOpened] = useState(false);
  const shouldOpen = requested && !missing && (opened || ready);
  if (shouldOpen !== opened) setOpened(shouldOpen);

  useEffect(() => {
    if (requested && missing) onClose();
  }, [requested, missing, onClose]);

  const reload = () => {
    void mapping.refetch().then(() => setVersion((v) => v + 1));
  };

  let body;
  if (mapping.data) {
    body = (
      <MappingEditor
        key={`${mapping.data.id}:${version}`}
        mapping={mapping.data}
        onDirtyChange={onDirtyChange}
        onSaved={() => setVersion((v) => v + 1)}
        onReload={reload}
        onGone={onClose}
      />
    );
  } else if (mapping.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, mapping.error)}</Text>
        <Button onClick={() => void mapping.refetch()}>
          {tCommon("retry")}
        </Button>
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
      title={mapping.data?.name ?? t("detail.title")}
      badges={mapping.data && <HealthBadges mapping={mapping.data} />}
    >
      {body}
    </BottomPanel>
  );
}
