import { Button, Center, Loader, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { BottomPanel } from "../../components/BottomPanel";
import { useSource, useSourceTypes } from "./api";
import { ConnectionSection } from "./ConnectionSection";
import { CredentialSection } from "./CredentialSection";
import { DetailsSection } from "./DetailsSection";
import { EditSection } from "./EditSection";
import { SourceBadges } from "./SourceBadges";
import { SourceDangerZone } from "./SourceDangerZone";
import { StatusSection } from "./StatusSection";

/**
 * `sourceId` is the source asked for, or null for none. The last one shown
 * stays rendered while the panel slides away.
 */
export function SourcePanel({
  sourceId,
  onClose,
}: {
  sourceId: number | null;
  onClose: () => void;
}) {
  const [shownId, setShownId] = useState(sourceId);
  if (sourceId !== null && sourceId !== shownId) setShownId(sourceId);
  if (shownId === null) return null;
  return (
    <LoadedSourcePanel
      sourceId={shownId}
      requested={sourceId !== null}
      onClose={onClose}
    />
  );
}

/** Opens once the source has loaded, as `DevicePanel` does. */
function LoadedSourcePanel({
  sourceId,
  requested,
  onClose,
}: {
  sourceId: number;
  requested: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("sources");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const source = useSource(sourceId);
  const types = useSourceTypes();
  const missing =
    source.error instanceof ApiError && source.error.status === 404;
  const ready = source.data !== undefined || (source.isError && !missing);

  const [opened, setOpened] = useState(false);
  const shouldOpen = requested && !missing && (opened || ready);
  if (shouldOpen !== opened) setOpened(shouldOpen);

  useEffect(() => {
    if (requested && missing) onClose();
  }, [requested, missing, onClose]);

  let body;
  if (source.data && !types.isPending) {
    const data = source.data;
    const fields =
      types.data?.find((type) => type.name === data.type)?.settings ?? [];
    body = (
      <Stack>
        <DetailsSection source={data} />
        <EditSection
          key={JSON.stringify([
            data.id,
            data.name,
            data.base_url,
            data.settings,
            fields,
          ])}
          source={data}
          fields={fields}
        />
        <CredentialSection source={data} />
        <ConnectionSection key={data.id} source={data} />
        <StatusSection source={data} />
        <SourceDangerZone source={data} onDeleted={onClose} />
      </Stack>
    );
  } else if (source.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, source.error)}</Text>
        <Button onClick={() => void source.refetch()}>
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
      title={source.data?.name ?? t("detail.title")}
      badges={source.data && <SourceBadges source={source.data} />}
    >
      {body}
    </BottomPanel>
  );
}
