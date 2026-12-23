import { CloseButton, Group, Paper, Title, Transition } from "@mantine/core";
import { clamp, useWindowEvent } from "@mantine/hooks";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import classes from "./BottomPanel.module.css";

/** Heights are percentages of the viewport height. */
const DEFAULT_HEIGHT = 75;
const MIN_HEIGHT = 25;
const MAX_HEIGHT = 90;
const KEY_STEP = 5;

const clampHeight = (height: number) => clamp(height, MIN_HEIGHT, MAX_HEIGHT);

/**
 * A non-modal panel over the bottom of the page. The page above stays usable,
 * so this isn't a dialog: no overlay, focus trap or scroll lock. The grabber
 * at the top resizes it by pointer or arrow keys.
 */
export function BottomPanel({
  opened,
  onClose,
  title,
  badges,
  actions,
  children,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  badges?: ReactNode;
  /** Buttons in the header, before the close button. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);
  const cssHeight = `${height}dvh`;

  useWindowEvent("keydown", (event) => {
    if (!opened || event.key !== "Escape" || event.defaultPrevented) return;
    // The Escape belongs to a modal open above the panel.
    if (document.querySelector('[aria-modal="true"]')) return;
    onClose();
  });

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    // Keeps the moves coming once the pointer leaves the grabber.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { startY: event.clientY, startHeight: height };
  };
  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (!start) return;
    const moved = ((start.startY - event.clientY) / window.innerHeight) * 100;
    setHeight(clampHeight(start.startHeight + moved));
  };
  const endDrag = () => {
    drag.current = null;
  };

  const resizeByKey = (event: KeyboardEvent<HTMLElement>) => {
    const next = {
      ArrowUp: height + KEY_STEP,
      ArrowDown: height - KEY_STEP,
      Home: MIN_HEIGHT,
      End: MAX_HEIGHT,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setHeight(clampHeight(next));
  };

  return (
    <>
      {/* Room to scroll the page's last rows above the panel. */}
      {opened && <div aria-hidden="true" style={{ height: cssHeight }} />}
      <Transition
        mounted={opened}
        transition="slide-up"
        duration={200}
        onEntered={() => {
          // Someone may have clicked into the panel while it slid up.
          if (!panel.current?.contains(document.activeElement)) {
            panel.current?.focus();
          }
        }}
      >
        {(styles) => (
          <Paper
            ref={panel}
            component="section"
            aria-labelledby={titleId}
            tabIndex={-1}
            className={classes.panel}
            style={{ ...styles, height: cssHeight }}
          >
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={t("resizePanel")}
              aria-valuemin={MIN_HEIGHT}
              aria-valuemax={MAX_HEIGHT}
              aria-valuenow={Math.round(height)}
              tabIndex={0}
              className={classes.grabArea}
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={resizeByKey}
            >
              <div className={classes.grabber} />
            </div>
            <Group
              className={classes.header}
              justify="space-between"
              wrap="nowrap"
            >
              <Group gap="xs">
                <Title order={2} size="h3" id={titleId}>
                  {title}
                </Title>
                {badges}
              </Group>
              <Group gap="xs" wrap="nowrap">
                {actions}
                <CloseButton aria-label={t("close")} onClick={onClose} />
              </Group>
            </Group>
            <div className={classes.body}>{children}</div>
          </Paper>
        )}
      </Transition>
    </>
  );
}
