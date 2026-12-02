import {
  Alert,
  Button,
  Center,
  List,
  Loader,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { type ServerSetting, useServerSettings } from "./api";
import { groupSettings, isKnownGroup } from "./groups";
import { SettingsSection } from "./SettingsSection";
import { settingLabel } from "./settingText";

export function ServerSettingsPage() {
  const { t } = useTranslation("serverSettings");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const settings = useServerSettings();
  // Held only while the page is open: the server can't say when it restarted.
  const [needsRestart, setNeedsRestart] = useState<string[]>([]);

  const applied = (saved: ServerSetting[]) => {
    const keys = saved.filter((s) => s.restart_required).map((s) => s.key);
    if (keys.length === 0) return;
    setNeedsRestart((current) => [
      ...current,
      ...keys.filter((key) => !current.includes(key)),
    ]);
  };

  let body;
  if (settings.isPending) {
    body = (
      <Center p="xl">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  } else if (settings.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, settings.error)}</Text>
        <Button onClick={() => void settings.refetch()}>
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  } else {
    body = groupSettings(settings.data).map(([group, rows]) => (
      <SettingsSection
        key={group}
        title={isKnownGroup(group) ? t(`groups.${group}`) : group}
        settings={rows}
        onApplied={applied}
      />
    ));
  }

  return (
    <Stack>
      <Title order={1}>{t("title")}</Title>
      {needsRestart.length > 0 && (
        <Alert color="yellow" title={t("restart.title")}>
          <Text size="sm">{t("restart.message")}</Text>
          <List size="sm">
            {needsRestart.map((key) => (
              <List.Item key={key}>{settingLabel(t, key)}</List.Item>
            ))}
          </List>
        </Alert>
      )}
      {body}
    </Stack>
  );
}
