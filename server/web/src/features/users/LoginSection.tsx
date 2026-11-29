import { Alert, Anchor, Button, Group, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorText } from "../../api/errorText";
import { confirmDanger } from "../../components/confirmDanger";
import { SecretReveal } from "../../components/SecretReveal";
import { Section } from "../../components/Section";
import { Timestamp } from "../../components/Timestamp";
import { isLoopbackUrl } from "../../lib/loopback";
import { useMe } from "../auth/api";
import { useCan } from "../auth/can";
import {
  type UserDetail,
  useIssueInvite,
  useLogOutUserEverywhere,
  useRevokeInvites,
  useUnlockUser,
} from "./api";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text component="div">{children}</Text>
    </div>
  );
}

function LoopbackWarning() {
  const { t } = useTranslation("users");
  const can = useCan();
  return (
    <Alert color="yellow" title={t("access.loopback.title")}>
      <Stack gap="xs">
        <Text size="sm">{t("access.loopback.message")}</Text>
        {/* A new tab, so following it doesn't close the reveal and lose the code. */}
        {can("server_settings.manage") ? (
          <Anchor
            size="sm"
            href="/server-settings"
            target="_blank"
            rel="noopener"
          >
            {t("access.loopback.fix")}
          </Anchor>
        ) : (
          <Text size="sm">{t("access.loopback.askAdmin")}</Text>
        )}
      </Stack>
    </Alert>
  );
}

function useNotifyResult() {
  const { t: tErrors } = useTranslation("errors");
  return {
    onSuccess: (message: string) => () =>
      notifications.show({ color: "green", message }),
    onError: (error: unknown) =>
      notifications.show({ color: "red", message: errorText(tErrors, error) }),
  };
}

function InviteControls({ user }: { user: UserDetail }) {
  const { t } = useTranslation("users");
  const { onError } = useNotifyResult();
  const invite = useIssueInvite(user.id);
  const reinvite = user.login !== null;
  const disabled = user.status === "disabled";
  const label = reinvite ? t("access.reinvite") : t("access.invite");

  const issue = async () => {
    const warnings = [
      reinvite && t("access.confirmReinvite"),
      user.open_invite_expires_at !== null && t("access.confirmReplace"),
    ].filter(Boolean);
    if (warnings.length > 0) {
      const ok = await confirmDanger({
        title: label,
        message: warnings.join(" "),
        target: user.display_name,
        confirmLabel: label,
      });
      if (!ok) return;
    }
    invite.mutate(undefined, { onError });
  };

  return (
    <Stack gap="xs">
      <Group>
        <Button
          variant="default"
          disabled={disabled}
          loading={invite.isPending}
          onClick={() => void issue()}
        >
          {label}
        </Button>
      </Group>
      {disabled && (
        <Text size="sm" c="dimmed">
          {t("access.enableToInvite")}
        </Text>
      )}
      <SecretReveal
        opened={invite.data !== undefined}
        title={t("access.revealTitle", { name: user.display_name })}
        link={
          invite.data && { label: t("access.link"), value: invite.data.url }
        }
        secrets={
          invite.data
            ? [{ label: t("access.code"), value: invite.data.code }]
            : []
        }
        warning={
          invite.data && isLoopbackUrl(invite.data.url) && <LoopbackWarning />
        }
        onDone={() => invite.reset()}
      />
    </Stack>
  );
}

/** Everything about how a user gets in: login, lock, invites and sessions. */
export function LoginSection({ user }: { user: UserDetail }) {
  const { t } = useTranslation("users");
  const self = useMe().data?.id === user.id;
  const { onSuccess, onError } = useNotifyResult();
  const unlock = useUnlockUser(user.id);
  const revoke = useRevokeInvites(user.id);
  const logOut = useLogOutUserEverywhere(user.id);
  const { login } = user;

  const confirmRevoke = async () => {
    const ok = await confirmDanger({
      title: t("access.revoke"),
      message: t("access.confirmRevoke"),
      target: user.display_name,
      confirmLabel: t("access.revoke"),
    });
    if (ok) {
      revoke.mutate(undefined, {
        onSuccess: onSuccess(t("access.revoked")),
        onError,
      });
    }
  };

  const confirmLogOut = async () => {
    const ok = await confirmDanger({
      title: t("access.logOut"),
      message: t("access.confirmLogOut"),
      target: user.display_name,
      confirmLabel: t("access.logOut"),
    });
    if (ok) {
      logOut.mutate(undefined, {
        onSuccess: onSuccess(t("access.loggedOut")),
        onError,
      });
    }
  };

  return (
    <Section title={t("access.title")} order={3}>
      <Field label={t("access.login")}>
        {login === null
          ? t("access.noLogin")
          : login.provider === "local"
            ? login.username
            : (login.label ?? login.provider)}
      </Field>

      {user.locked && (
        <Group>
          <Text>{t("access.locked")}</Text>
          <Button
            variant="default"
            loading={unlock.isPending}
            onClick={() =>
              unlock.mutate(undefined, {
                onSuccess: onSuccess(t("access.unlocked")),
                onError,
              })
            }
          >
            {t("access.unlock")}
          </Button>
        </Group>
      )}

      {user.open_invite_expires_at !== null && (
        <Group align="flex-end">
          <Field label={t("access.inviteExpires")}>
            <Timestamp value={user.open_invite_expires_at} />
          </Field>
          <Button
            variant="default"
            color="red"
            loading={revoke.isPending}
            onClick={() => void confirmRevoke()}
          >
            {t("access.revoke")}
          </Button>
        </Group>
      )}

      {!user.is_owner && <InviteControls user={user} />}

      {self ? (
        <Stack gap={4}>
          <Text size="sm" c="dimmed">
            {t("access.logOutSelf")}
          </Text>
          <Anchor component={Link} to="/account" size="sm">
            {t("access.accountPage")}
          </Anchor>
        </Stack>
      ) : (
        <Group>
          <Button
            color="red"
            variant="light"
            loading={logOut.isPending}
            onClick={() => void confirmLogOut()}
          >
            {t("access.logOut")}
          </Button>
        </Group>
      )}
    </Section>
  );
}
