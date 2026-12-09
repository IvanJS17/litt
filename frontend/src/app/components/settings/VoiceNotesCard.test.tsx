import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VoiceNotesCard } from "./VoiceNotesCard";

vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: () => null,
  needsMfaVerification: async () => false,
}));

const base = { provider: null, hasGroqKey: false, onSaveKey: vi.fn().mockResolvedValue(true), onRemoveKey: vi.fn().mockResolvedValue(true) };

describe("VoiceNotesCard", () => {
  it("with no key that transcribes, says so and gives the three steps to add Groq", () => {
    render(<VoiceNotesCard {...base} />);
    expect(screen.getByText(/No saved key transcribes yet/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Voice notes" })).toBeInTheDocument();
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent("Create an account at console.groq.com.");
    expect(steps[1]).toHaveTextContent("create a new key and copy it");
    expect(steps[2]).toHaveTextContent("Paste it below and save.");
    expect(screen.getByRole("link", { name: "Open Groq" })).toHaveAttribute("href", "https://console.groq.com/");
    expect(screen.getByText(/never uses a key of its own for a client's material/)).toBeInTheDocument();
  });

  it("pastes and saves the key", async () => {
    const onSaveKey = vi.fn().mockResolvedValue(true);
    render(<VoiceNotesCard {...base} onSaveKey={onSaveKey} />);
    fireEvent.change(screen.getByLabelText("Groq key"), { target: { value: "gsk_synthetic" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(onSaveKey).toHaveBeenCalledWith("gsk_synthetic"));
  });

  it("names the provider that transcribes, and shows no guide when OpenAI or Mistral already does", () => {
    render(<VoiceNotesCard {...base} provider="openai" />);
    expect(screen.getByText("Today they are transcribed with the firm's OpenAI key.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByLabelText("Groq key")).toBeNull();
  });

  it("with Groq already transcribing, drops the three steps and keeps the key field with Save and Remove", () => {
    render(<VoiceNotesCard {...base} provider="groq" hasGroqKey />);
    expect(screen.getByText("Today they are transcribed with the firm's Groq key.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Groq" })).toBeNull();
    expect(screen.getByLabelText("Groq key")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();
  });

  it("shows nothing to a member who cannot manage the firm's keys", () => {
    render(<VoiceNotesCard {...base} canManage={false} />);
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByLabelText("Groq key")).toBeNull();
  });
});
