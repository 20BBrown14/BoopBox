"""Commands the API sends to a box on its `cmd` topic. A new command is an entry
here plus firmware support; the box lists the ones it accepts in its status."""

from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict

from app.models import Cmd, CmdName


class NoArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DeviceCmd(Cmd):
    """A thin `cmd` with the command's arguments as extra top-level fields."""

    model_config = ConfigDict(extra="allow")


@dataclass(frozen=True)
class Command:
    name: CmdName
    permission: str
    args: type[BaseModel] = NoArgs

    def build(self, args: BaseModel) -> DeviceCmd:
        return DeviceCmd(cmd=self.name, **args.model_dump())


REGISTRY: dict[str, Command] = {
    command.name: command
    for command in (
        Command(CmdName.resume, "device.control"),
        Command(CmdName.pause, "device.control"),
        Command(CmdName.stop, "device.control"),
        Command(CmdName.volume_up, "device.control"),
        Command(CmdName.volume_down, "device.control"),
    )
}
