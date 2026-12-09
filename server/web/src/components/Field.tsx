import { Text } from "@mantine/core";
import type { ReactNode } from "react";

/** A read-only value with a dimmed label above it. */
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text component="div">{children}</Text>
    </div>
  );
}
