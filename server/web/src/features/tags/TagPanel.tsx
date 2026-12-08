import { Alert, Button, Center, Loader, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { BottomPanel } from "../../components/BottomPanel";
import { Field } from "../../components/Field";
import { Section } from "../../components/Section";
import { Timestamp } from "../../components/Timestamp";
import { type Device, useAllDevices } from "../devices/api";
import { AddMappingModal } from "../mappings/AddMappingModal";
import { openMappingState } from "../mappings/openMapping";
import { normalizeSlug } from "../mappings/validation";
import { type Tag, useTag } from "./api";
import { boxName, SlugText, TagMapping } from "./tagText";

/**
 * `tagId` is the tag asked for, or null for none. The last one shown stays
 * rendered while the panel slides away.
 */
export function TagPanel({
  tagId,
  onClose,
}: {
  tagId: number | null;
  onClose: () => void;
}) {
  const [shownId, setShownId] = useState(tagId);
  if (tagId !== null && tagId !== shownId) setShownId(tagId);
  if (shownId === null) return null;
  return (
    <LoadedTagPanel
      tagId={shownId}
      requested={tagId !== null}
      onClose={onClose}
    />
  );
}

/** Opens once the tag has loaded, as `MappingPanel` does. */
function LoadedTagPanel({
  tagId,
  requested,
  onClose,
}: {
  tagId: number;
  requested: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("tags");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const tag = useTag(tagId);
  const devices = useAllDevices();
  const missing = tag.error instanceof ApiError && tag.error.status === 404;
  const ready = tag.data !== undefined || (tag.isError && !missing);

  const [opened, setOpened] = useState(false);
  const shouldOpen = requested && !missing && (opened || ready);
  if (shouldOpen !== opened) setOpened(shouldOpen);

  useEffect(() => {
    if (requested && missing) onClose();
  }, [requested, missing, onClose]);

  let body;
  if (tag.data) {
    body = <TagDetail tag={tag.data} devices={devices.data?.items ?? []} />;
  } else if (tag.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, tag.error)}</Text>
        <Button onClick={() => void tag.refetch()}>{tCommon("retry")}</Button>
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
      title={tag.data?.uid ?? t("detail.title")}
      badges={tag.data && !tag.data.mapping && <TagMapping tag={tag.data} />}
    >
      {body}
    </BottomPanel>
  );
}

function TagDetail({ tag, devices }: { tag: Tag; devices: readonly Device[] }) {
  const { t } = useTranslation("tags");
  const navigate = useNavigate();
  const [settingUp, { open: openSetUp, close: closeSetUp }] =
    useDisclosure(false);
  const openMapping = (id: number) =>
    void navigate("/mappings", { state: openMappingState(id) });

  let mapping;
  if (tag.mapping) {
    const { id, name } = tag.mapping;
    mapping = (
      <>
        <Text>{name}</Text>
        <Button
          variant="default"
          style={{ alignSelf: "flex-start" }}
          onClick={() => openMapping(id)}
        >
          {t("detail.open")}
        </Button>
      </>
    );
  } else if (tag.slug_valid) {
    mapping = (
      <>
        <Text c="dimmed">{t("statusHint.unmapped")}</Text>
        <Button style={{ alignSelf: "flex-start" }} onClick={openSetUp}>
          {t("detail.setUp")}
        </Button>
        <AddMappingModal
          opened={settingUp}
          onClose={closeSetUp}
          onCreated={openMapping}
          initialSlug={normalizeSlug(tag.last_slug)}
        />
      </>
    );
  } else {
    mapping = <Text c="dimmed">{t("statusHint.invalid")}</Text>;
  }

  return (
    <Stack>
      <Section title={t("detail.sightings")} order={3}>
        {tag.rewritten && (
          <Alert color="blue" variant="light">
            {t("detail.rewritten")}
          </Alert>
        )}
        <Sighting
          label={t("detail.firstSeen")}
          at={tag.first_seen_at}
          box={boxName(devices, tag.first_seen_device_id)}
          slug={tag.first_slug}
        />
        <Sighting
          label={t("detail.lastSeen")}
          at={tag.last_seen_at}
          box={boxName(devices, tag.last_seen_device_id)}
          slug={tag.last_slug}
        />
      </Section>
      <Section title={t("detail.mapping")} order={3}>
        {mapping}
      </Section>
    </Stack>
  );
}

function Sighting({
  label,
  at,
  box,
  slug,
}: {
  label: string;
  at: string;
  box: string;
  slug: string;
}) {
  const { t } = useTranslation("tags");
  return (
    <Stack gap="xs">
      <Field label={label}>
        <Timestamp value={at} />
      </Field>
      <Field label={t("detail.box")}>{box}</Field>
      <Field label={t("detail.slug")}>
        <SlugText slug={slug} />
      </Field>
    </Stack>
  );
}
