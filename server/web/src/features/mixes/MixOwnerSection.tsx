import { Button, Group, Select, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { Section } from "../../components/Section";
import { useUsers } from "../users/api";
import { type MixDetail, useSetMixOwner } from "./api";

const ALL_USERS_LIMIT = 200;

/**
 * The server owner's: outside the draft, like Write to tag. It bumps the
 * mix's `updated_at`, so it waits for unsaved changes to be saved. Users load
 * when the select first opens.
 */
export function MixOwnerSection({
  mix,
  dirty,
  onChanged,
}: {
  mix: MixDetail;
  dirty: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation("mixes");
  const { t: tErrors } = useTranslation("errors");
  const [opened, setOpened] = useState(false);
  const users = useUsers(
    { limit: ALL_USERS_LIMIT, offset: 0, sort: "display_name", order: "asc" },
    { enabled: opened },
  );
  const setOwner = useSetMixOwner(mix.id);
  const [chosen, setChosen] = useState(String(mix.owner.id));

  // The server takes any live user who isn't disabled.
  const options = (users.data?.items ?? [])
    .filter((user) => user.status !== "disabled" || user.id === mix.owner.id)
    .map((user) => ({ value: String(user.id), label: user.display_name }));
  if (!options.some((option) => option.value === String(mix.owner.id))) {
    options.unshift({
      value: String(mix.owner.id),
      label: mix.owner.display_name,
    });
  }
  const unchanged = chosen === String(mix.owner.id);

  const change = () => {
    setOwner.mutate(Number(chosen), {
      onSuccess: () => {
        notifications.show({ color: "green", message: t("owner.changed") });
        onChanged();
      },
      onError: (error) =>
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        }),
    });
  };

  return (
    <Section title={t("owner.title")} order={3}>
      <Group align="flex-end" gap="xs" wrap="nowrap">
        <Select
          label={t("owner.label")}
          data={options}
          value={chosen}
          onChange={(value) => {
            if (value !== null) setChosen(value);
          }}
          allowDeselect={false}
          searchable={true}
          onDropdownOpen={() => setOpened(true)}
          style={{ flex: 1 }}
        />
        <Button
          variant="default"
          disabled={unchanged || dirty}
          loading={setOwner.isPending}
          onClick={change}
        >
          {t("owner.change")}
        </Button>
      </Group>
      {dirty && (
        <Text size="sm" c="dimmed">
          {t("owner.saveFirst")}
        </Text>
      )}
    </Section>
  );
}
