import { Paper, Stack, Title, type TitleOrder } from "@mantine/core";
import { type ReactNode, useId } from "react";

export function Section({
  title,
  order = 2,
  children,
}: {
  title: string;
  order?: TitleOrder;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <Paper
      p="md"
      withBorder={true}
      component="section"
      aria-labelledby={headingId}
    >
      <Stack>
        <Title order={order} size="h4" id={headingId}>
          {title}
        </Title>
        {children}
      </Stack>
    </Paper>
  );
}
