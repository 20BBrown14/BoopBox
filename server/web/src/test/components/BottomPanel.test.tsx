import { screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { expect, test, vi } from "vitest";
import { renderWithProviders } from "../render";
import { BottomPanel } from "../../components/BottomPanel";

async function renderPanel() {
  const view = renderWithProviders(
    <BottomPanel opened={true} onClose={vi.fn()} title="Panel">
      <p>Body</p>
    </BottomPanel>,
  );
  const grabber = await screen.findByRole("separator", {
    name: "Resize panel",
  });
  return { ...view, grabber };
}

const heightOf = (grabber: HTMLElement) =>
  Number(grabber.getAttribute("aria-valuenow"));

test("the arrow keys resize it within its limits", async () => {
  const { user, grabber } = await renderPanel();
  expect(heightOf(grabber)).toBe(60);
  grabber.focus();

  await user.keyboard("{ArrowUp}");
  expect(heightOf(grabber)).toBe(65);
  await user.keyboard("{End}{ArrowUp}");
  expect(heightOf(grabber)).toBe(90);
  await user.keyboard("{Home}{ArrowDown}");
  expect(heightOf(grabber)).toBe(25);
  await user.keyboard("{ArrowDown}");
  expect(heightOf(grabber)).toBe(25);
});

test("dragging the grabber up makes it taller", async () => {
  const { user, grabber } = await renderPanel();
  const tenPercent = window.innerHeight / 10;

  await user.pointer([
    { keys: "[MouseLeft>]", target: grabber, coords: { clientY: 500 } },
    { target: grabber, coords: { clientY: 500 - tenPercent } },
    { keys: "[/MouseLeft]", target: grabber },
  ]);
  expect(heightOf(grabber)).toBe(70);

  // Released, so moving no longer resizes.
  await user.pointer({ target: grabber, coords: { clientY: 0 } });
  expect(heightOf(grabber)).toBe(70);
});

test("opening doesn't take focus from a field clicked while it slid up", async () => {
  function Harness() {
    const [opened, setOpened] = useState(false);
    useEffect(() => setOpened(true), []);
    return (
      <BottomPanel opened={opened} onClose={vi.fn()} title="Panel">
        <input aria-label="Field" />
      </BottomPanel>
    );
  }
  renderWithProviders(<Harness />);
  const field = await screen.findByLabelText("Field");
  field.focus();

  // Past the 200ms slide, when the panel would otherwise focus itself.
  await new Promise((resolve) => setTimeout(resolve, 400));

  expect(field).toHaveFocus();
});

test("an opened panel takes focus", async () => {
  function Harness() {
    const [opened, setOpened] = useState(false);
    useEffect(() => setOpened(true), []);
    return (
      <BottomPanel opened={opened} onClose={vi.fn()} title="Panel">
        <p>Body</p>
      </BottomPanel>
    );
  }
  renderWithProviders(<Harness />);

  const panel = await screen.findByRole("region", { name: "Panel" });
  await waitFor(() => expect(panel).toHaveFocus());
});

test("the height applies to the panel and the page's spacer", async () => {
  const { user, grabber } = await renderPanel();
  grabber.focus();
  await user.keyboard("{ArrowDown}");

  const panel = screen.getByRole("region", { name: "Panel" });
  expect(panel.style.height).toBe("55dvh");
  const spacer = panel.previousElementSibling as HTMLElement;
  expect(spacer).toHaveAttribute("aria-hidden", "true");
  expect(spacer.style.height).toBe("55dvh");
});
