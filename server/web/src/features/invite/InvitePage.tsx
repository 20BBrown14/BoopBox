import {
  Alert,
  Button,
  Center,
  Loader,
  Paper,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ApiError } from "../../api/ApiError";
import { errorText } from "../../api/errorText";
import { applyApiError } from "../../api/formErrors";
import { useMe } from "../auth/api";
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  passwordLengthOk,
} from "../auth/passwordLength";
import { useInviteCheck, useRedeemInvite } from "./api";
import {
  cleanUsername,
  codeFromHash,
  USERNAME_MAX,
  USERNAME_MIN,
  usernameOk,
} from "./validation";

interface InviteValues {
  username: string;
  password: string;
  confirm: string;
}

function isInvalidCode(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function Card({ children }: { children: ReactNode }) {
  return (
    <Center mih="100vh" p="md">
      <Paper w="100%" maw={400} p="lg" withBorder={true}>
        {children}
      </Paper>
    </Center>
  );
}

function RedeemForm({
  code,
  displayName,
  onInvalid,
}: {
  code: string;
  displayName: string;
  onInvalid: () => void;
}) {
  const { t } = useTranslation("invite");
  const { t: tErrors } = useTranslation("errors");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();
  const redeem = useRedeemInvite();

  // Controlled, since the username is rewritten (lowercased) as it is typed.
  const form = useForm<InviteValues>({
    mode: "controlled",
    initialValues: { username: "", password: "", confirm: "" },
    transformValues: (values) => ({
      ...values,
      username: cleanUsername(values.username),
    }),
    validate: {
      username: (value) =>
        usernameOk(cleanUsername(value))
          ? null
          : t("form.usernameRule", { min: USERNAME_MIN, max: USERNAME_MAX }),
      password: (value) =>
        passwordLengthOk(value)
          ? null
          : t("form.passwordLength", { min: PASSWORD_MIN, max: PASSWORD_MAX }),
      confirm: (value, values) =>
        value === values.password ? null : t("form.mismatch"),
    },
  });

  const submit = ({ username, password }: InviteValues) =>
    redeem.mutate(
      { code, username, password },
      {
        onSuccess: () => {
          void navigate("/", { replace: true });
          // The session is now this user's, so nothing cached still applies.
          queryClient.clear();
        },
        onError: (error) => {
          if (isInvalidCode(error)) onInvalid();
          else if (error instanceof ApiError && error.status === 409) {
            form.setFieldError("username", t("form.usernameTaken"));
          } else applyApiError(form, error, tErrors);
        },
      },
    );

  return (
    <form onSubmit={form.onSubmit(submit)} noValidate={true}>
      <Stack>
        <Title order={1}>{t("welcome", { name: displayName })}</Title>
        <Text>{t("intro")}</Text>
        {me.data && (
          <Alert color="yellow">
            {t("switchAccount", { name: me.data.display_name })}
          </Alert>
        )}
        <TextInput
          label={t("form.username")}
          description={t("form.usernameHint")}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required={true}
          data-autofocus={true}
          {...form.getInputProps("username")}
          onChange={(event) =>
            form.setFieldValue(
              "username",
              event.currentTarget.value.toLowerCase(),
            )
          }
        />
        <PasswordInput
          label={t("form.password")}
          description={t("form.passwordHint", { min: PASSWORD_MIN })}
          autoComplete="new-password"
          required={true}
          {...form.getInputProps("password")}
        />
        <PasswordInput
          label={t("form.confirm")}
          autoComplete="new-password"
          required={true}
          {...form.getInputProps("confirm")}
        />
        <Button type="submit" loading={redeem.isPending}>
          {t("form.submit")}
        </Button>
      </Stack>
    </form>
  );
}

export function InvitePage() {
  const { t } = useTranslation("invite");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const location = useLocation();
  const navigate = useNavigate();
  const [code] = useState(() => codeFromHash(location.hash));
  const [invalid, setInvalid] = useState(false);
  const check = useInviteCheck(code);

  const hasHash = location.hash !== "";
  useEffect(() => {
    if (hasHash) void navigate({ hash: "" }, { replace: true });
  }, [hasHash, navigate]);

  if (code === null || invalid || isInvalidCode(check.error)) {
    return (
      <Card>
        <Stack>
          <Title order={1}>{t("invalid.title")}</Title>
          <Text>{t("invalid.message")}</Text>
        </Stack>
      </Card>
    );
  }

  if (check.isError) {
    return (
      <Card>
        <Stack align="center">
          <Text>{errorText(tErrors, check.error)}</Text>
          <Button onClick={() => void check.refetch()}>
            {tCommon("retry")}
          </Button>
        </Stack>
      </Card>
    );
  }

  if (!check.data) {
    return (
      <Center h="100vh">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }

  return (
    <Card>
      <RedeemForm
        code={code}
        displayName={check.data.display_name}
        onInvalid={() => setInvalid(true)}
      />
    </Card>
  );
}
