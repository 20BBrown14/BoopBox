import { screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import keys from "../../../api/server-setting-keys.json";
import type { ServerSetting } from "../../../features/serverSettings/api";
import { HIDDEN_KEYS } from "../../../features/serverSettings/groups";
import { SettingField } from "../../../features/serverSettings/SettingField";
import {
  settingHelp,
  settingLabel,
} from "../../../features/serverSettings/settingText";
import {
  type FieldValue,
  initialValue,
} from "../../../features/serverSettings/values";
import i18n from "../../../i18n";
import { serverSettingsFixture } from "../../handlers/serverSettings";
import { renderWithProviders } from "../../render";

function fixture(key: string): ServerSetting {
  const setting = serverSettingsFixture().find((s) => s.key === key);
  if (!setting) throw new Error(`no fixture for ${key}`);
  return setting;
}

function Harness({
  setting,
  onChange,
  readOnly,
}: {
  setting: ServerSetting;
  onChange: (value: FieldValue) => void;
  readOnly?: boolean;
}) {
  const [value, setValue] = useState(initialValue(setting));
  return (
    <SettingField
      setting={setting}
      value={value}
      readOnly={readOnly}
      replacing={setting.secret}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

function renderField(setting: ServerSetting, readOnly = false) {
  const onChange = vi.fn<(value: FieldValue) => void>();
  const view = renderWithProviders(
    <Harness setting={setting} onChange={onChange} readOnly={readOnly} />,
  );
  return { ...view, onChange };
}

test("integer emits numbers and shows the help text", async () => {
  const { user, onChange } = renderField(fixture("auth.lockout_minutes"));
  const input = screen.getByRole("textbox", { name: "Lock length (minutes)" });
  expect(input).toHaveAccessibleDescription(/stays locked/);

  await user.clear(input);
  await user.type(input, "42");

  expect(onChange).toHaveBeenLastCalledWith(42);
});

test("boolean emits true and false", async () => {
  const { user, onChange } = renderField(fixture("mqtt.tls"));
  expect(
    screen.getByRole("switch", { name: "Use TLS" }),
  ).toHaveAccessibleDescription("Encrypt the connection to the broker.");

  await user.click(screen.getByRole("switch", { name: /^Use TLS/ }));
  expect(onChange).toHaveBeenLastCalledWith(true);
  await user.click(screen.getByRole("switch", { name: /^Use TLS/ }));
  expect(onChange).toHaveBeenLastCalledWith(false);
});

test("enum emits the chosen value", async () => {
  const { user, onChange } = renderField(fixture("streaming.mode"));

  await user.click(screen.getByRole("combobox", { name: "streaming.mode" }));
  await user.click(await screen.findByRole("option", { name: "redirect" }));

  expect(onChange).toHaveBeenLastCalledWith("redirect");
});

test("string emits text", async () => {
  const { user, onChange } = renderField(fixture("mqtt.host"));
  const input = screen.getByRole("textbox", { name: "Broker host" });
  expect(input).toHaveAccessibleDescription(/MQTT broker/);

  await user.clear(input);
  await user.type(input, "broker");

  expect(onChange).toHaveBeenLastCalledWith("broker");
});

test("long strings get a textarea", () => {
  renderField(fixture("mqtt.tls_ca"));

  const input = screen.getByRole("textbox", { name: "CA certificate" });
  expect(input.tagName).toBe("TEXTAREA");
});

test("a secret being replaced is a password field", async () => {
  const { user, onChange } = renderField(fixture("mqtt.password"));

  await user.type(screen.getByLabelText("Password"), "hunter2");

  expect(onChange).toHaveBeenLastCalledWith("hunter2");
});

describe("read-only", () => {
  test("text and number inputs are read-only", () => {
    renderField(fixture("mqtt.host"), true);
    expect(
      screen.getByRole("textbox", { name: "Broker host" }),
    ).toHaveAttribute("readonly");
  });

  test("a switch is disabled", () => {
    renderField(fixture("mqtt.tls"), true);
    expect(screen.getByRole("switch", { name: /^Use TLS/ })).toBeDisabled();
  });

  test("a secret shows whether it's set, with no Replace", () => {
    const setting = { ...fixture("mqtt.password"), is_set: true };
    renderWithProviders(
      <SettingField
        setting={setting}
        value=""
        onChange={() => {}}
        readOnly={true}
      />,
    );
    expect(screen.getByText("Set")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
  });
});

test("an unknown key is labelled with the key itself", () => {
  const t = i18n.getFixedT("en", "serverSettings");
  expect(settingLabel(t, "future.thing")).toBe("future.thing");
  expect(settingHelp(t, "future.thing")).toBeUndefined();
});

test.each(keys.filter((key) => !HIDDEN_KEYS.includes(key)))(
  "%s has an English label and help",
  (key) => {
    const t = i18n.getFixedT("en", "serverSettings");
    expect(settingLabel(t, key)).not.toBe(key);
    expect(settingHelp(t, key)).toBeTruthy();
  },
);
