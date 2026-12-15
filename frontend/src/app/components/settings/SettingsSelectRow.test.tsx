import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsSelectRow } from "./SettingsSelectRow";

const options = [
  { value: "balanced", label: "Balanced", description: "A middle path." },
  { value: "plain", label: "Plain and Simple", description: "Everyday words." },
];

describe("SettingsSelectRow", () => {
  it("names the menu by its label and the value it shows, with no aria-label hiding it", () => {
    render(
      <SettingsSelectRow id="tone" label="Tone" options={options} value="balanced" onChange={vi.fn()} />,
    );

    const trigger = screen.getByRole("button", { name: "Tone Balanced" });
    expect(trigger).toHaveAttribute("id", "tone");
    expect(trigger).not.toHaveAttribute("aria-label");
    // The visible texts are what name it: label first, then the value.
    const [labelId, valueId] = (trigger.getAttribute("aria-labelledby") ?? "").split(" ");
    expect(document.getElementById(labelId)).toHaveTextContent("Tone");
    expect(document.getElementById(valueId)).toHaveTextContent("Balanced");
  });

  it("follows the value as it changes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <SettingsSelectRow id="tone" label="Tone" options={options} value="balanced" onChange={onChange} />,
    );

    await user.click(screen.getByRole("button", { name: "Tone Balanced" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Plain and Simple" }));
    expect(onChange).toHaveBeenCalledWith("plain");

    rerender(
      <SettingsSelectRow id="tone" label="Tone" options={options} value="plain" onChange={onChange} />,
    );
    expect(screen.getByRole("button", { name: "Tone Plain and Simple" })).toBeInTheDocument();
  });

  it("says what it waits for while the value loads", () => {
    render(
      <SettingsSelectRow id="tone" label="Tone" options={options} value={null} onChange={vi.fn()} />,
    );

    const trigger = screen.getByRole("button", { name: "Tone Loading..." });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("aria-busy", "true");
  });
});
