import {
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Stack,
  Text,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/errorText";
import { globalReaction } from "../../api/queryClient";
import { Section } from "../../components/Section";
import { useMe } from "../auth/api";
import {
  type Grants,
  type PermissionCatalog,
  usePermissionCatalog,
  useReplaceUserPermissions,
  useUserPermissions,
} from "../permissions/api";
import {
  permissionDescription,
  permissionLabel,
} from "../permissions/permissionText";
import type { UserDetail } from "./api";

/** Sorted, without empty device entries, so equal sets compare equal. */
function normalized({ global, devices }: Grants): Grants {
  return {
    global: [...new Set(global)].sort(),
    devices: Object.fromEntries(
      Object.entries(devices)
        .filter(([, ids]) => ids.length > 0)
        .map(([device, ids]) => [device, [...new Set(ids)].sort()] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
}

function sameGrants(a: Grants, b: Grants): boolean {
  return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
}

/**
 * Holds the whole grant set, global and per device, so one Save covers both.
 * Starts from the server's grants; the parent keys it by them.
 */
function GrantsEditor({
  userId,
  catalog,
  saved,
  readOnly,
}: {
  userId: number;
  catalog: PermissionCatalog;
  saved: Grants;
  readOnly: boolean;
}) {
  const { t } = useTranslation("permissions");
  const { t: tErrors } = useTranslation("errors");
  const replace = useReplaceUserPermissions(userId);
  const [grants, setGrants] = useState(saved);
  const unchanged = sameGrants(grants, saved);

  const globalCapable = catalog.permissions.filter(
    (permission) => permission.scope !== "device",
  );

  // mutateAsync: a successful save remounts this editor, and mutate's
  // callbacks don't run once it has unmounted.
  const save = () =>
    void replace.mutateAsync(normalized(grants)).then(
      () => notifications.show({ color: "green", message: t("section.saved") }),
      (error: unknown) => {
        // Field errors name `global` or `devices.<id>`, which aren't inputs.
        if (globalReaction(error) !== null) return;
        notifications.show({
          color: "red",
          message: errorText(tErrors, error),
        });
      },
    );

  return (
    <Stack>
      <Checkbox.Group
        label={t("section.global")}
        value={grants.global}
        onChange={(global) => setGrants((current) => ({ ...current, global }))}
        readOnly={readOnly}
      >
        <Stack gap="sm" mt="xs">
          {globalCapable.map(({ id }) => (
            <Checkbox
              key={id}
              value={id}
              label={permissionLabel(t, id)}
              description={permissionDescription(t, id)}
              disabled={readOnly}
            />
          ))}
        </Stack>
      </Checkbox.Group>
      {!readOnly && (
        <Group>
          <Button
            disabled={unchanged}
            loading={replace.isPending}
            onClick={save}
          >
            {t("section.save")}
          </Button>
          <Button
            variant="default"
            disabled={unchanged || replace.isPending}
            onClick={() => setGrants(saved)}
          >
            {t("section.reset")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

export function PermissionsSection({ user }: { user: UserDetail }) {
  const { t } = useTranslation("permissions");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const self = useMe().data?.id === user.id;
  const catalog = usePermissionCatalog(!user.is_owner);
  const grants = useUserPermissions(user.id, !user.is_owner);

  let body;
  if (user.is_owner) {
    body = (
      <>
        <Text fw={500}>{t("section.owner")}</Text>
        <Text size="sm" c="dimmed">
          {t("section.ownerNote")}
        </Text>
      </>
    );
  } else if (catalog.isError || grants.isError) {
    body = (
      <Stack align="flex-start">
        <Text>{errorText(tErrors, catalog.error ?? grants.error)}</Text>
        <Button
          variant="default"
          onClick={() => {
            if (catalog.isError) void catalog.refetch();
            if (grants.isError) void grants.refetch();
          }}
        >
          {tCommon("retry")}
        </Button>
      </Stack>
    );
  } else if (!catalog.data || !grants.data) {
    body = (
      <Center p="md">
        <Loader size="sm" aria-label={tCommon("loading")} />
      </Center>
    );
  } else {
    const saved = { global: grants.data.global, devices: grants.data.devices };
    body = (
      <>
        {self && (
          <Text size="sm" c="dimmed">
            {t("section.self")}
          </Text>
        )}
        <GrantsEditor
          key={JSON.stringify(normalized(saved))}
          userId={user.id}
          catalog={catalog.data}
          saved={saved}
          readOnly={self}
        />
      </>
    );
  }

  return (
    <Section title={t("section.title")} order={3}>
      {body}
    </Section>
  );
}
