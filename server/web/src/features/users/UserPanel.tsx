import { Button, Center, Loader, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { BottomPanel } from "../../components/BottomPanel";
import { useUser } from "./api";
import { DangerZoneSection } from "./DangerZoneSection";
import { LoginSection } from "./LoginSection";
import { PermissionsSection } from "./PermissionsSection";
import { ProfileSection } from "./ProfileSection";
import { OwnerBadge, StatusBadge } from "./UserBadges";

/**
 * `userId` is the user asked for, or null for none. The last one shown stays
 * rendered while the panel slides away.
 */
export function UserPanel({
  userId,
  onClose,
}: {
  userId: number | null;
  onClose: () => void;
}) {
  const [shownId, setShownId] = useState(userId);
  if (userId !== null && userId !== shownId) setShownId(userId);
  if (shownId === null) return null;
  return (
    <LoadedUserPanel
      userId={shownId}
      requested={userId !== null}
      onClose={onClose}
    />
  );
}

/**
 * Opens once the user has loaded, so an unknown id never opens it. Once open,
 * it stays open while switching users and shows a loader in between.
 */
function LoadedUserPanel({
  userId,
  requested,
  onClose,
}: {
  userId: number;
  requested: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("users");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const user = useUser(userId);
  const missing = user.error instanceof ApiError && user.error.status === 404;
  const ready = user.data !== undefined || (user.isError && !missing);

  const [opened, setOpened] = useState(false);
  const shouldOpen = requested && !missing && (opened || ready);
  if (shouldOpen !== opened) setOpened(shouldOpen);

  useEffect(() => {
    if (requested && missing) onClose();
  }, [requested, missing, onClose]);

  let body;
  if (user.data) {
    const { display_name, email } = user.data;
    body = (
      <Stack>
        <ProfileSection
          key={JSON.stringify([user.data.id, display_name, email])}
          user={user.data}
        />
        <LoginSection user={user.data} />
        <PermissionsSection user={user.data} />
        <DangerZoneSection user={user.data} onDeleted={onClose} />
      </Stack>
    );
  } else if (user.isError) {
    body = (
      <Stack align="center" p="xl">
        <Text>{errorText(tErrors, user.error)}</Text>
        <Button onClick={() => void user.refetch()}>{tCommon("retry")}</Button>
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
      title={user.data?.display_name ?? t("detail.title")}
      badges={
        user.data && (
          <>
            {user.data.is_owner && <OwnerBadge />}
            <StatusBadge status={user.data.status} />
          </>
        )
      }
    >
      {body}
    </BottomPanel>
  );
}
