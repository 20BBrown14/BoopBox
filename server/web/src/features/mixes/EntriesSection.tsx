import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from "@mantine/core";
import type { UseFormReturnType } from "@mantine/form";
import {
  IconArrowDown,
  IconArrowUp,
  IconMusic,
  IconPlaylist,
  IconPlus,
  IconReplace,
  IconTrash,
} from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Section } from "../../components/Section";
import {
  type DraftEntry,
  type MixDraft,
  newEntry,
  type PickedNode,
  replaced,
} from "./draft";
import classes from "./EntriesSection.module.css";
import { ItemPicker } from "./ItemPicker";

type Action = "up" | "down" | "remove";
type Health = "unknown" | "ok" | "missing" | "unusable";

const HEALTH_COLORS: Record<Health, string> = {
  unknown: "gray",
  ok: "green",
  missing: "red",
  unusable: "orange",
};

function healthOf(entry: DraftEntry): Health {
  return entry.source_usable ? entry.status : "unusable";
}

function rowErrors(errors: Record<string, ReactNode>, index: number) {
  const path = `entries.${index}`;
  return Object.entries(errors)
    .filter(([key]) => key === path || key.startsWith(`${path}.`))
    .map(([key, message]) => ({ key, message }));
}

export function EntriesSection({
  form,
  checking,
  onCheck,
  readOnly = false,
}: {
  form: UseFormReturnType<MixDraft>;
  checking: boolean;
  onCheck: () => void;
  /** The list only: no reorder, remove, replace, add or check. */
  readOnly?: boolean;
}) {
  const { t } = useTranslation("mixes");
  const entries = form.values.entries;
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const checkButton = useRef<HTMLButtonElement>(null);
  // Set before a move or remove, and focused once the list has re-rendered.
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    (target === "check"
      ? checkButton.current
      : buttons.current.get(target)
    )?.focus();
  }, [entries]);

  const buttonRef =
    (key: string, action: Action) => (node: HTMLButtonElement | null) => {
      if (node) buttons.current.set(`${key}:${action}`, node);
      else buttons.current.delete(`${key}:${action}`);
    };

  const move = (from: number, to: number) => {
    const last = entries.length - 1;
    let action: Action = to < from ? "up" : "down";
    if (to === 0) action = "down";
    if (to === last) action = "up";
    pendingFocus.current = `${entries[from].key}:${action}`;
    form.reorderListItem("entries", { from, to });
  };

  const remove = (index: number) => {
    const next = entries[index + 1] ?? entries[index - 1];
    pendingFocus.current = next ? `${next.key}:remove` : "check";
    form.removeListItem("entries", index);
  };

  const [pickerOpen, setPickerOpen] = useState(false);
  // Kept after close, so the title doesn't change while the modal fades out.
  const [replacing, setReplacing] = useState<DraftEntry | null>(null);
  const openPicker = (entry: DraftEntry | null) => {
    setReplacing(entry);
    setPickerOpen(true);
  };
  const pick = (node: PickedNode, source: { id: number; name: string }) => {
    if (replacing === null) {
      form.insertListItem("entries", newEntry(node, source));
      return;
    }
    const index = entries.findIndex((entry) => entry.key === replacing.key);
    if (index >= 0) {
      // Replace goes away once the entry isn't missing.
      pendingFocus.current = `${replacing.key}:remove`;
      form.replaceListItem("entries", index, replaced(entries[index], node));
    }
    setPickerOpen(false);
  };

  let checkBlocked: string | null = null;
  if (form.isDirty()) checkBlocked = t("entries.saveFirst");
  else if (entries.length === 0) checkBlocked = t("entries.nothingToCheck");
  const listError = form.errors.entries;

  return (
    <Section title={t("entries.title")} order={3}>
      {entries.length === 0 ? (
        <Text c="dimmed">
          {readOnly ? t("entries.emptyReadOnly") : t("entries.empty")}
        </Text>
      ) : (
        <ol className={classes.list}>
          {entries.map((entry, index) => {
            const label = entry.title ?? entry.item;
            const kind = t(`entries.kind.${entry.kind}`);
            const health = healthOf(entry);
            return (
              <li key={entry.key} className={classes.row}>
                <Group justify="space-between" gap="xs">
                  <Group gap="sm" wrap="nowrap" className={classes.what}>
                    <Tooltip label={kind}>
                      <ThemeIcon
                        variant="light"
                        color="gray"
                        role="img"
                        aria-label={kind}
                      >
                        {entry.kind === "item" ? (
                          <IconMusic size={16} />
                        ) : (
                          <IconPlaylist size={16} />
                        )}
                      </ThemeIcon>
                    </Tooltip>
                    <Stack gap={0} miw={0}>
                      <Text
                        truncate="end"
                        ff={entry.title === null ? "monospace" : undefined}
                      >
                        {label}
                      </Text>
                      <Text size="sm" c="dimmed" truncate="end">
                        {entry.source_name ?? t("entries.deletedSource")}
                      </Text>
                    </Stack>
                  </Group>
                  <Group gap={4} wrap="nowrap">
                    <Badge color={HEALTH_COLORS[health]} variant="light">
                      {t(`entries.health.${health}`)}
                    </Badge>
                    {!readOnly && (
                      <>
                        <Tooltip label={t("entries.moveUp")}>
                          <ActionIcon
                            ref={buttonRef(entry.key, "up")}
                            variant="subtle"
                            color="gray"
                            aria-label={t("entries.moveUpLabel", {
                              title: label,
                            })}
                            disabled={index === 0}
                            onClick={() => move(index, index - 1)}
                          >
                            <IconArrowUp size={16} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label={t("entries.moveDown")}>
                          <ActionIcon
                            ref={buttonRef(entry.key, "down")}
                            variant="subtle"
                            color="gray"
                            aria-label={t("entries.moveDownLabel", {
                              title: label,
                            })}
                            disabled={index === entries.length - 1}
                            onClick={() => move(index, index + 1)}
                          >
                            <IconArrowDown size={16} />
                          </ActionIcon>
                        </Tooltip>
                        {entry.status === "missing" && entry.source_usable && (
                          <Tooltip label={t("entries.replace")}>
                            <ActionIcon
                              variant="subtle"
                              color="gray"
                              aria-label={t("entries.replaceLabel", {
                                title: label,
                              })}
                              onClick={() => openPicker(entry)}
                            >
                              <IconReplace size={16} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                        <Tooltip label={t("entries.remove")}>
                          <ActionIcon
                            ref={buttonRef(entry.key, "remove")}
                            variant="subtle"
                            color="red"
                            aria-label={t("entries.removeLabel", {
                              title: label,
                            })}
                            onClick={() => remove(index)}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </>
                    )}
                  </Group>
                </Group>
                {rowErrors(form.errors, index).map(({ key, message }) => (
                  <Text key={key} size="sm" c="red" mt={4}>
                    {message}
                  </Text>
                ))}
              </li>
            );
          })}
        </ol>
      )}
      {listError && (
        <Text size="sm" c="red">
          {listError}
        </Text>
      )}
      {!readOnly && (
        <>
          <Group>
            <Button
              variant="default"
              leftSection={<IconPlus size={16} />}
              onClick={() => openPicker(null)}
            >
              {t("entries.add")}
            </Button>
            <Tooltip label={checkBlocked} disabled={checkBlocked === null}>
              {/* Disabled by data-disabled, not `disabled`, so it keeps focus
              and its tooltip. */}
              <Button
                ref={checkButton}
                variant="default"
                loading={checking}
                data-disabled={checkBlocked !== null || undefined}
                aria-disabled={checkBlocked !== null || undefined}
                onClick={() => {
                  if (checkBlocked === null) onCheck();
                }}
              >
                {t("entries.check")}
              </Button>
            </Tooltip>
          </Group>
          <ItemPicker
            opened={pickerOpen}
            onClose={() => setPickerOpen(false)}
            entries={entries}
            replacing={replacing}
            onPick={pick}
          />
        </>
      )}
    </Section>
  );
}
