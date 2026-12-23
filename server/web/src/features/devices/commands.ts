import {
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconVolume,
  IconVolume2,
} from "@tabler/icons-react";

/** Commands the UI has an icon and label for. Others show by name. */
export const COMMAND_ICONS = {
  resume: IconPlayerPlay,
  pause: IconPlayerPause,
  stop: IconPlayerStop,
  volume_down: IconVolume2,
  volume_up: IconVolume,
};

export type KnownCommand = keyof typeof COMMAND_ICONS;

export function isKnownCommand(name: string): name is KnownCommand {
  return Object.hasOwn(COMMAND_ICONS, name);
}
