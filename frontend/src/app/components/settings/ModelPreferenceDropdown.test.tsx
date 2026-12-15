import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ModelOption } from "@mike/client";
import { SettingsLabel } from "./SettingsText";
import { ModelPreferenceDropdown } from "./ModelPreferenceDropdown";

const options: ModelOption[] = [
  { id: "model-a", label: "Model A", group: "Local" },
  { id: "model-b", label: "Model B", group: "Local" },
] as ModelOption[];

function Row({ value }: { value: string }) {
  return (
    <>
      <SettingsLabel id="title-label">Chat title generation</SettingsLabel>
      <ModelPreferenceDropdown
        labelId="title-label"
        value={value}
        options={options}
        emptyOptionLabel="Automatic"
        onChange={vi.fn()}
      />
    </>
  );
}

describe("ModelPreferenceDropdown", () => {
  it("is named by the task it sets and the model it shows", () => {
    render(<Row value="model-a" />);

    const trigger = screen.getByRole("button", { name: "Chat title generation Model A" });
    expect(trigger).not.toHaveAttribute("aria-label");
    const [labelId, valueId] = (trigger.getAttribute("aria-labelledby") ?? "").split(" ");
    expect(labelId).toBe("title-label");
    expect(document.getElementById(valueId)).toHaveTextContent("Model A");
  });

  it("says which task an empty choice is for", () => {
    render(<Row value="" />);
    expect(screen.getByRole("button", { name: "Chat title generation Automatic" })).toBeInTheDocument();
  });

  it("keeps the task in the name after a pick", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Row value="model-a" />);
    await user.click(screen.getByRole("button", { name: "Chat title generation Model A" }));
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(1);
    await user.keyboard("{Escape}");

    rerender(<Row value="model-b" />);
    expect(screen.getByRole("button", { name: "Chat title generation Model B" })).toBeInTheDocument();
  });
});
