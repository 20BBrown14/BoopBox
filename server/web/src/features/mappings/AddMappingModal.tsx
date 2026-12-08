import { Button, Group, Modal, Stack, TextInput } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/ApiError";
import { applyApiError } from "../../api/formErrors";
import { cleanText } from "../users/validation";
import { useCreateMapping } from "./api";
import {
  nameProblem,
  normalizeSlug,
  proposeSlug,
  SLUG_MAX,
  slugProblem,
} from "./validation";

interface AddMappingValues {
  name: string;
  slug: string;
}

/** `initialSlug` fills the slug, as when setting up a tag that was read. */
export function AddMappingModal({
  opened,
  onClose,
  onCreated,
  initialSlug = "",
}: {
  opened: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
  initialSlug?: string;
}) {
  const { t } = useTranslation("mappings");
  return (
    <Modal opened={opened} onClose={onClose} title={t("add.title")}>
      {/* Only mounted while open, so closing forgets what was typed. */}
      <AddMappingForm
        initialSlug={initialSlug}
        onCancel={onClose}
        onCreated={(id) => {
          onClose();
          onCreated(id);
        }}
      />
    </Modal>
  );
}

function AddMappingForm({
  initialSlug,
  onCancel,
  onCreated,
}: {
  initialSlug: string;
  onCancel: () => void;
  onCreated: (id: number) => void;
}) {
  const { t } = useTranslation("mappings");
  const { t: tCommon } = useTranslation();
  const { t: tErrors } = useTranslation("errors");
  const create = useCreateMapping();
  const form = useForm<AddMappingValues>({
    mode: "controlled",
    initialValues: { name: "", slug: initialSlug },
    validate: {
      name: (value) => nameProblem(t, value),
      slug: (value) => slugProblem(t, value),
    },
  });

  const cancel = () => {
    create.reset();
    onCancel();
  };

  const submit = (values: AddMappingValues) => {
    const slug = normalizeSlug(values.slug);
    create.mutate(
      { name: cleanText(values.name), slug: slug === "" ? null : slug },
      {
        onSuccess: (mapping) => onCreated(mapping.id),
        onError: (error) => {
          if (
            error instanceof ApiError &&
            error.status === 409 &&
            error.field === "slug"
          ) {
            form.setFieldError("slug", t("form.slugTaken"));
            return;
          }
          applyApiError(form, error, tErrors);
        },
      },
    );
  };

  return (
    <form onSubmit={form.onSubmit(submit)} noValidate={true}>
      <Stack>
        <TextInput
          label={t("form.name")}
          description={t("form.nameHint")}
          required={true}
          autoComplete="off"
          data-autofocus={true}
          {...form.getInputProps("name")}
        />
        <TextInput
          label={t("form.slug")}
          description={t("form.slugHint", { max: SLUG_MAX })}
          placeholder={proposeSlug(form.values.name) || undefined}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          {...form.getInputProps("slug")}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={cancel}>
            {tCommon("cancel")}
          </Button>
          <Button type="submit" loading={create.isPending}>
            {t("add.submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
