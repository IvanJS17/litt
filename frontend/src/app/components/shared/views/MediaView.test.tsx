import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaView, mediaBody } from "./MediaView";

const api = vi.hoisted(() => ({ getDocumentFile: vi.fn(), getDocumentMedia: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => api);

const media = (patch: Record<string, unknown>) => ({ kind: "image", status: "ready", reason: null, provider: "claude", text: null, ...patch });

beforeEach(() => {
  api.getDocumentFile.mockReset().mockResolvedValue({ blob: new Blob(["x"], { type: "image/png" }), filename: "x.png" });
  api.getDocumentMedia.mockReset();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:synthetic"), revokeObjectURL: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

describe("MediaView", () => {
  it("shows the picture with what the firm's key read from it, labelled as automatic", async () => {
    api.getDocumentMedia.mockResolvedValue(media({ text: "Lectura automática de la imagen\n\nRecibo de renta por $12,500.00" }));
    render(<MediaView documentId="d" filename="recibo.png" kind="image" />);
    expect(await screen.findByRole("img", { name: "recibo.png" })).toHaveAttribute("src", "blob:synthetic");
    expect(await screen.findByText("Recibo de renta por $12,500.00")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Automatic reading of the image" })).toBeInTheDocument();
    expect(screen.getByText(/It can be wrong/)).toBeInTheDocument();
  });

  it("plays a voice note and shows its transcript with the provider that made it", async () => {
    api.getDocumentFile.mockResolvedValue({ blob: new Blob(["x"], { type: "audio/ogg" }), filename: "n.ogg" });
    api.getDocumentMedia.mockResolvedValue(media({ kind: "audio", provider: "groq", text: "Transcripción automática\n\nHola, necesito un contrato." }));
    const { container } = render(<MediaView documentId="d" filename="n.ogg" kind="audio" />);
    await waitFor(() => expect(container.querySelector("audio")).toHaveAttribute("src", "blob:synthetic"));
    expect(container.querySelector("audio")).toHaveAttribute("controls");
    expect(await screen.findByText("Hola, necesito un contrato.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Automatic transcript" })).toBeInTheDocument();
    expect(screen.getByText(/Groq transcribed it with the firm's key/)).toBeInTheDocument();
  });

  it.each([
    ["image", "no_vision", /Donna's model does not read images/, /choose, in the firm's settings, a Donna model that reads images/],
    ["audio", "no_transcription_key", /Voice note not transcribed: the firm has no OpenAI, Mistral or Groq key/, /add a Groq key in the firm's settings/],
  ])("says plainly why a %s was not read (%s), and what can be done", async (kind, reason, line, hint) => {
    api.getDocumentMedia.mockResolvedValue(media({ kind, status: kind === "image" ? "unread" : "untranscribed", reason, text: "x" }));
    render(<MediaView documentId="d" filename="f" kind={kind as "image" | "audio"} />);
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.getByText(hint)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Automatic/ })).toBeNull();
  });

  it("opens the original picture in another tab", async () => {
    api.getDocumentMedia.mockResolvedValue(media({ text: "Lectura automática de la imagen\n\nTexto" }));
    render(<MediaView documentId="d" filename="recibo.png" kind="image" />);
    const link = await screen.findByRole("link", { name: "Open recibo.png in a new tab" });
    expect(link).toHaveAttribute("href", "blob:synthetic");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });

  it.each([
    ["image", "no_donna_model", "It was saved before the firm chose the Donna model. To read it, upload a new version."],
    ["image", "no_firm_key", "It was saved before the firm saved the key for the Donna model. To read it, upload a new version."],
    ["audio", "no_transcription_key", "It was saved before the firm saved the transcription key. To transcribe it, upload a new version."],
  ])("a %s saved before the setup (%s) says so once the cause no longer holds, without the old instruction", async (kind, reason, line) => {
    api.getDocumentMedia.mockResolvedValue(media({ kind, status: kind === "image" ? "unread" : "untranscribed", reason, text: "x", outdated: true, settings_org_id: "org-1" }));
    render(<MediaView documentId="d" filename="f" kind={kind as "image" | "audio"} />);
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.queryByText(/An administrator can/)).toBeNull();
    expect(screen.queryByRole("link", { name: /firm settings/ })).toBeNull();
  });

  it("links the settings path only for somebody who can administer, and writes it with ›", async () => {
    api.getDocumentMedia.mockResolvedValue(media({ kind: "audio", status: "untranscribed", reason: "no_transcription_key", text: "x" }));
    const { unmount } = render(<MediaView documentId="d" filename="n.ogg" kind="audio" />);
    expect(await screen.findByText(/firm's settings › Voice notes \(3 steps\)/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Voice notes/ })).toBeNull();
    unmount();
    api.getDocumentMedia.mockResolvedValue(media({ kind: "audio", status: "untranscribed", reason: "no_transcription_key", text: "x", settings_org_id: "org-1" }));
    render(<MediaView documentId="d" filename="n.ogg" kind="audio" />);
    const link = await screen.findByRole("link", { name: "Open firm settings › Voice notes" });
    expect(link.getAttribute("href")).toContain("org-1");
  });

  it("says it is reading while the job runs, and asks again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getDocumentMedia.mockResolvedValueOnce(media({ status: "processing" })).mockResolvedValue(media({ text: "Lectura automática de la imagen\n\nListo" }));
    render(<MediaView documentId="d" filename="f.png" kind="image" />);
    expect((await screen.findAllByText("Reading the image…")).length).toBeGreaterThan(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_500);
    });
    expect(await screen.findByText("Listo")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("offers a retry when the file cannot be opened", async () => {
    api.getDocumentFile.mockRejectedValueOnce(new Error("down"));
    api.getDocumentMedia.mockResolvedValue(media({ text: "Lectura automática de la imagen\n\nTexto" }));
    render(<MediaView documentId="d" filename="f.png" kind="image" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The file could not be opened.");
    api.getDocumentFile.mockResolvedValue({ blob: new Blob(["x"], { type: "image/png" }), filename: "f.png" });
    await act(async () => {
      screen.getByRole("button", { name: "Try again" }).click();
    });
    expect(await screen.findByRole("img", { name: "f.png" })).toBeInTheDocument();
  });

  it("strips the server's label line from a reading, and keeps any other text whole", () => {
    expect(mediaBody("Transcripción automática\n\nHola")).toBe("Hola");
    expect(mediaBody("[Imagen sin leer]")).toBe("[Imagen sin leer]");
    expect(mediaBody(null)).toBe("");
  });
});
