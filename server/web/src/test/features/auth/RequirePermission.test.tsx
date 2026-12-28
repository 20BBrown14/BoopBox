import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { App } from "../../../App";
import type { Permission } from "../../../features/auth/can";
import { meFixture, meHandler, userFixture } from "../../handlers/me";
import { renderWithProviders } from "../../render";
import { server } from "../../server";

const EVERY_GLOBAL: Permission[] = [
  "users.manage",
  "devices.manage",
  "sources.manage",
  "mixes.edit",
  "ota.manage",
  "server_settings.manage",
  "device.view",
  "device.control",
  "device.manage",
];

async function navLabels() {
  const nav = await screen.findByRole("navigation", { name: "Main" });
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent);
}

describe("nav", () => {
  test("the owner sees every item", async () => {
    server.use(meHandler(meFixture()));
    renderWithProviders(<App />, { route: "/devices" });
    expect(await navLabels()).toEqual([
      "Devices",
      "Mixes",
      "Tags",
      "Sources",
      "Users",
      "Server settings",
      "Account",
    ]);
  });

  test("a user without grants sees devices, mixes and account", async () => {
    server.use(meHandler(userFixture()));
    renderWithProviders(<App />, { route: "/devices" });
    expect(await navLabels()).toEqual(["Devices", "Mixes", "Account"]);
  });

  test("each grant shows its item", async () => {
    server.use(meHandler(userFixture({ global: ["users.manage"] })));
    renderWithProviders(<App />, { route: "/devices" });
    expect(await navLabels()).toEqual(["Devices", "Mixes", "Users", "Account"]);
  });

  test("Tags is the server owner's, whatever a user holds", async () => {
    server.use(meHandler(userFixture({ global: [...EVERY_GLOBAL] })));
    renderWithProviders(<App />, { route: "/devices" });
    expect(await navLabels()).not.toContain("Tags");
  });

  test("a device grant doesn't show a global item", async () => {
    server.use(
      meHandler(userFixture({ devices: { "boop-1": ["users.manage"] } })),
    );
    renderWithProviders(<App />, { route: "/devices" });
    expect(await navLabels()).toEqual(["Devices", "Mixes", "Account"]);
  });
});

describe("guarded pages", () => {
  test.each([
    "/users",
    "/users/7",
    "/server-settings",
    "/sources",
    "/sources/1",
  ])("%s without the permission shows NoPermission", async (route) => {
    server.use(meHandler(userFixture()));
    renderWithProviders(<App />, { route });
    expect(
      await screen.findByRole("heading", { level: 1, name: "No permission" }),
    ).toBeInTheDocument();
  });

  test.each(["/tags", "/tags/7"])(
    "%s is the server owner's, whatever a user holds",
    async (route) => {
      server.use(meHandler(userFixture({ global: [...EVERY_GLOBAL] })));
      renderWithProviders(<App />, { route });
      expect(
        await screen.findByRole("heading", { level: 1, name: "No permission" }),
      ).toBeInTheDocument();
    },
  );

  test("with the permission the page renders", async () => {
    server.use(meHandler(userFixture({ global: ["server_settings.manage"] })));
    renderWithProviders(<App />, { route: "/server-settings" });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Server settings" }),
    ).toBeInTheDocument();
  });
});
