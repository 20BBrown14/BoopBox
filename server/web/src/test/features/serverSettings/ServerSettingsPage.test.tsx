import { notifications } from "@mantine/notifications";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { App } from "../../../App";
import {
  createServerSettingsStore,
  serverSettingsHandlers,
  type ServerSettingsStore,
  settingFixture,
} from "../../handlers/serverSettings";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

let store: ServerSettingsStore;
let writes: string[];

beforeEach(() => {
  store = createServerSettingsStore();
  writes = [];
  server.use(
    // Returns nothing, so MSW falls through to the store's handlers.
    http.all("*/api/server-settings/:key", async ({ request, params }) => {
      const body = request.method === "PUT" ? await request.clone().text() : "";
      writes.push(`${request.method} ${String(params.key)} ${body}`.trim());
    }),
    ...serverSettingsHandlers(store),
  );
});

afterEach(() => {
  notifications.clean();
});

function changeInStore(key: string, value: unknown) {
  const setting = store.settings.find((s) => s.key === key)!;
  setting.value = value;
  setting.is_default = false;
}

async function openPage() {
  const view = renderWithProviders(<App />, { route: "/server-settings" });
  await screen.findByRole("region", { name: "MQTT" });
  const section = (title: string) =>
    within(screen.getByRole("region", { name: title }));
  const type = async (title: string, label: string, value: string) => {
    const input = section(title).getByRole("textbox", { name: label });
    await view.user.clear(input);
    if (value !== "") await view.user.type(input, value);
  };
  const saveSection = (title: string) =>
    view.user.click(section(title).getByRole("button", { name: "Save" }));
  return { ...view, section, type, saveSection };
}

async function dialog() {
  return within(await screen.findByRole("dialog"));
}

function sectionTitles() {
  return screen
    .getAllByRole("region")
    .map((region) => within(region).getAllByRole("heading")[0].textContent);
}

function restartAlert() {
  return screen
    .queryAllByRole("alert")
    .find((alert) => within(alert).queryByText("Restart the server to apply"));
}

describe("grouping", () => {
  test("sections come in a set order and streaming.mode is hidden", async () => {
    await openPage();

    expect(sectionTitles()).toEqual([
      "General",
      "MQTT",
      "Sign-in",
      "History and retention",
      "Backups",
      "Generated secrets",
    ]);
    expect(screen.queryByText("streaming.mode")).toBeNull();
  });

  test("retention keys share a section", async () => {
    const { section } = await openPage();
    const retention = section("History and retention");

    expect(
      retention.getByRole("textbox", { name: "Sign-in history (days)" }),
    ).toBeInTheDocument();
    expect(
      retention.getByRole("textbox", { name: "Boop history (days)" }),
    ).toBeInTheDocument();
  });

  test("an unknown prefix gets its own section after the known ones", async () => {
    store.settings.push(
      settingFixture({ key: "future.thing", value: 1, default: 1 }),
    );
    await openPage();

    expect(sectionTitles().at(-1)).toBe("future");
    expect(
      screen.getByRole("textbox", { name: "future.thing" }),
    ).toBeInTheDocument();
  });
});

describe("saving a section", () => {
  test("sends every change in the section, in order", async () => {
    const { section, type, saveSection } = await openPage();
    const save = section("MQTT").getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await type("MQTT", "Broker host", "broker");
    await type("MQTT", "CA certificate", "pem");
    expect(save).toBeEnabled();
    await saveSection("MQTT");

    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(writes).toEqual([
      'PUT mqtt.host {"value":"broker"}',
      'PUT mqtt.tls_ca {"value":"pem"}',
    ]);
    expect(save).toBeDisabled();
    expect(
      section("MQTT").getByRole("textbox", { name: "Broker host" }),
    ).toHaveValue("broker");
  });

  test("a section with nothing editable has no Save", async () => {
    const { section } = await openPage();

    expect(
      section("Generated secrets").queryByRole("button", { name: "Save" }),
    ).toBeNull();
  });

  test("an edit typed back to the server's value isn't a change", async () => {
    const { section, type } = await openPage();

    await type("MQTT", "Broker host", "other");
    await type("MQTT", "Broker host", "localhost");

    expect(
      section("MQTT").getByRole("button", { name: "Save" }),
    ).toBeDisabled();
  });

  test("strings are trimmed before saving", async () => {
    const { type, saveSection } = await openPage();

    await type("MQTT", "Broker host", "  broker  ");
    await saveSection("MQTT");

    await waitFor(() =>
      expect(writes).toEqual(['PUT mqtt.host {"value":"broker"}']),
    );
  });

  test("an invalid value blocks the whole section", async () => {
    const { type, saveSection } = await openPage();

    await type("Sign-in", "Lock length (minutes)", "5000");
    await saveSection("Sign-in");

    expect(await screen.findByText("Use at most 1440.")).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  test("a rejected value stays with its error while the rest save", async () => {
    server.use(
      http.put("*/api/server-settings/backup.directory", () =>
        HttpResponse.json(
          {
            code: "invalid_request",
            message: "can't write to this directory: denied",
            field: "value",
          },
          { status: 422 },
        ),
      ),
    );
    const { section, type, saveSection } = await openPage();

    await type("Backups", "Backup folder", "/nope");
    await type("Backups", "Backups to keep", "9");
    await saveSection("Backups");

    expect(
      await screen.findByText("can't write to this directory: denied"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Some changes weren't saved. Fix them and save again."),
    ).toBeInTheDocument();
    expect(writes).toEqual(['PUT backup.keep_count {"value":9}']);
    expect(
      section("Backups").getByRole("textbox", { name: "Backup folder" }),
    ).toHaveValue("/nope");
    expect(
      section("Backups").getByRole("button", { name: "Save" }),
    ).toBeEnabled();
  });

  test("saving one section keeps another section's edits", async () => {
    const { section, type, saveSection } = await openPage();

    await type("MQTT", "Broker host", "broker");
    await type("Sign-in", "Lock length (minutes)", "30");
    await saveSection("Sign-in");
    await screen.findByText("Saved.");

    expect(
      section("MQTT").getByRole("textbox", { name: "Broker host" }),
    ).toHaveValue("broker");
    expect(section("MQTT").getByRole("button", { name: "Save" })).toBeEnabled();
  });
});

describe("reset", () => {
  beforeEach(() => {
    changeInStore("mqtt.host", "broker");
  });

  test("waits for Save, then confirms with the default", async () => {
    const { user, section, saveSection } = await openPage();
    const mqtt = section("MQTT");
    expect(mqtt.getByText("Changed from default")).toBeInTheDocument();

    await user.click(mqtt.getByRole("button", { name: "Reset" }));
    expect(mqtt.getByText("Resets to default on save")).toBeInTheDocument();
    expect(mqtt.getByRole("textbox", { name: "Broker host" })).toHaveValue(
      "localhost",
    );
    expect(writes).toEqual([]);

    await saveSection("MQTT");
    const confirm = await dialog();
    expect(
      confirm.getByText("Broker host goes back to its default: localhost."),
    ).toBeInTheDocument();
    await user.click(confirm.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(writes).toEqual(["DELETE mqtt.host"]);
    expect(section("MQTT").queryByText("Changed from default")).toBeNull();
    expect(section("MQTT").queryByText("Resets to default on save")).toBeNull();
  });

  test("cancelling the confirm sends nothing and keeps the reset", async () => {
    const { user, section, saveSection } = await openPage();

    await user.click(section("MQTT").getByRole("button", { name: "Reset" }));
    await saveSection("MQTT");
    await user.click((await dialog()).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes).toEqual([]);
    expect(
      section("MQTT").getByText("Resets to default on save"),
    ).toBeInTheDocument();
  });

  test("can be undone", async () => {
    const { user, section } = await openPage();
    const mqtt = section("MQTT");

    await user.click(mqtt.getByRole("button", { name: "Reset" }));
    await user.click(mqtt.getByRole("button", { name: "Undo reset" }));

    expect(mqtt.getByRole("textbox", { name: "Broker host" })).toHaveValue(
      "broker",
    );
    expect(mqtt.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  test("editing the field afterwards replaces the reset", async () => {
    const { user, section, type, saveSection } = await openPage();

    await user.click(section("MQTT").getByRole("button", { name: "Reset" }));
    await type("MQTT", "Broker host", "elsewhere");
    await saveSection("MQTT");

    await waitFor(() =>
      expect(writes).toEqual(['PUT mqtt.host {"value":"elsewhere"}']),
    );
  });

  test("is only offered when not at the default", async () => {
    const { section } = await openPage();

    expect(
      section("Sign-in").queryByRole("button", { name: "Reset" }),
    ).toBeNull();
  });

  test("warns when the default keeps less", async () => {
    changeInStore("boops.retention_days", 0);
    const { user, section, saveSection } = await openPage();

    await user.click(
      section("History and retention").getByRole("button", { name: "Reset" }),
    );
    await saveSection("History and retention");

    expect(
      (await dialog()).getByText(/History older than the new limit/),
    ).toBeInTheDocument();
  });
});

describe("shorter retention", () => {
  async function saveRetention(value: string) {
    const view = await openPage();
    await view.type("History and retention", "Boop history (days)", value);
    await view.saveSection("History and retention");
    return view;
  }

  test("confirms before saving a shorter period", async () => {
    const { user } = await saveRetention("30");

    const confirm = await dialog();
    expect(
      confirm.getByText(/History older than the new limit/),
    ).toBeInTheDocument();
    expect(writes).toEqual([]);
    await user.click(confirm.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(writes).toEqual(['PUT boops.retention_days {"value":30}']),
    );
  });

  test("saves a longer period without asking", async () => {
    await saveRetention("120");

    await waitFor(() =>
      expect(writes).toEqual(['PUT boops.retention_days {"value":120}']),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("0 (forever) saves without asking", async () => {
    await saveRetention("0");

    await waitFor(() =>
      expect(writes).toEqual(['PUT boops.retention_days {"value":0}']),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("leaving forever counts as shorter", async () => {
    changeInStore("boops.retention_days", 0);

    await saveRetention("365");

    expect(await dialog()).toBeTruthy();
    expect(writes).toEqual([]);
  });

  test("one confirm covers every change in the section", async () => {
    const { user, type, saveSection } = await openPage();

    await type("History and retention", "Boop history (days)", "30");
    await type("History and retention", "Sign-in history (days)", "30");
    await saveSection("History and retention");

    const confirm = await dialog();
    expect(
      confirm.getAllByText(/History older than the new limit/),
    ).toHaveLength(1);
    await user.click(confirm.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes).toHaveLength(2));
    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
  });

  test("fewer backups to keep confirms too", async () => {
    const { type, saveSection } = await openPage();

    await type("Backups", "Backups to keep", "3");
    await saveSection("Backups");

    expect(
      (await dialog()).getByText(/Backups beyond the newest 3/),
    ).toBeInTheDocument();
  });
});

test("an env-overridden row is read-only and names the variable", async () => {
  const { section } = await openPage();
  const mqtt = section("MQTT");
  const port = mqtt.getByRole("textbox", { name: "Broker port" });

  expect(port).toHaveAttribute("readonly");
  expect(mqtt.getByText("BOOPBOX_MQTT_PORT")).toBeInTheDocument();
  expect(
    mqtt.getByText(/Remove it from the environment to manage it here/),
  ).toBeInTheDocument();
  expect(mqtt.queryByText("Changed from default")).toBeNull();
});

test("a generated secret says rotation isn't available", async () => {
  const { section } = await openPage();
  const secrets = section("Generated secrets");

  expect(secrets.getByText("Set")).toBeInTheDocument();
  expect(
    secrets.getByText("Generated by the server. Rotation isn't available yet."),
  ).toBeInTheDocument();
  expect(secrets.queryByRole("button")).toBeNull();
});

test("a secret is replaced without ever being shown", async () => {
  const { user, section, saveSection } = await openPage();
  const mqtt = section("MQTT");
  expect(mqtt.getByText("Not set")).toBeInTheDocument();

  await user.click(mqtt.getByRole("button", { name: "Replace" }));
  await user.type(mqtt.getByLabelText("Password"), "hunter2");
  await saveSection("MQTT");

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(store.secrets["mqtt.password"]).toBe("hunter2");
  expect(await section("MQTT").findByText("Set")).toBeInTheDocument();
  expect(screen.queryByDisplayValue("hunter2")).toBeNull();
});

test("cancelling a replacement drops it", async () => {
  const { user, section } = await openPage();
  const mqtt = section("MQTT");

  await user.click(mqtt.getByRole("button", { name: "Replace" }));
  await user.type(mqtt.getByLabelText("Password"), "hunter2");
  await user.click(mqtt.getByRole("button", { name: "Cancel" }));

  expect(mqtt.getByText("Not set")).toBeInTheDocument();
  expect(mqtt.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("saving MQTT settings shows a restart alert that stays", async () => {
  const { user, section, type, saveSection } = await openPage();
  expect(restartAlert()).toBeUndefined();

  await user.click(section("MQTT").getByRole("switch", { name: /^Use TLS/ }));
  await type("MQTT", "Broker host", "broker");
  await saveSection("MQTT");

  await waitFor(() => expect(restartAlert()).toBeDefined());
  const alert = within(restartAlert()!);
  expect(alert.getByText("Use TLS")).toBeInTheDocument();
  expect(alert.getByText("Broker host")).toBeInTheDocument();

  await type("Sign-in", "Lock length (minutes)", "30");
  await saveSection("Sign-in");
  await waitFor(() => expect(writes).toHaveLength(3));

  expect(restartAlert()).toBeDefined();
  expect(within(restartAlert()!).queryByText(/Lock length/)).toBeNull();
});

test("a non-MQTT save shows no restart alert", async () => {
  const { type, saveSection } = await openPage();

  await type("Sign-in", "Lock length (minutes)", "30");
  await saveSection("Sign-in");

  expect(await screen.findByText("Saved.")).toBeInTheDocument();
  expect(restartAlert()).toBeUndefined();
});
