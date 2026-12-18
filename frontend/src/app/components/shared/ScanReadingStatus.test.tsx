import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getScanReading, startScanReading, type ScanReadingState } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { ScanReadingStatus } from "./ScanReadingStatus";

vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getScanReading: vi.fn(),
  startScanReading: vi.fn(),
}));
vi.mock("@/app/lib/userFacingError", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/userFacingError")>()),
  notifyError: vi.fn(),
}));

const state = (patch: Partial<ScanReadingState> = {}): ScanReadingState => ({
  version_id: "v1",
  applicable: true,
  status: "none",
  error_code: null,
  key_available: true,
  can_edit: true,
  needs_reading: true,
  page_count: 7,
  textless_page_count: 7,
  progress: null,
  has_words: false,
  auto_start: false,
  estimated_cost_usd: 0.07,
  credits: null,
  ...patch,
});

beforeEach(() => {
  vi.mocked(getScanReading).mockReset();
  vi.mocked(startScanReading).mockReset();
  vi.mocked(notifyError).mockReset();
});
afterEach(() => vi.useRealTimers());

describe("ScanReadingStatus", () => {
  it("starts the reading by itself when the document is opened, and says it is reading, with progress when the service gives it", async () => {
    vi.mocked(getScanReading).mockResolvedValue(state({ auto_start: true }));
    vi.mocked(startScanReading).mockResolvedValue(state({ status: "processing", needs_reading: false, progress: 40 }));
    render(<ScanReadingStatus documentId="d1" />);
    expect(await screen.findByRole("status")).toHaveTextContent("Reading scan… 40%");
    expect(startScanReading).toHaveBeenCalledTimes(1);
    expect(startScanReading).toHaveBeenCalledWith("d1", { auto: true });
    // There is no "Read scan" button any more, and nothing is asked first.
    expect(screen.queryByRole("button", { name: "Read scan" })).toBeNull();
  });

  it("tells the person when the automatic start did not reach the server, and offers to try again", async () => {
    vi.mocked(getScanReading).mockResolvedValue(state({ auto_start: true }));
    vi.mocked(startScanReading).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(state({ status: "processing", needs_reading: false }));
    render(<ScanReadingStatus documentId="d1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The scan could not be read.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(startScanReading).toHaveBeenLastCalledWith("d1"));
    expect(await screen.findByText("Reading scan…")).toBeInTheDocument();
  });

  it("starts nothing when the server does not say to, shows nothing once read, and nothing at all for other files", async () => {
    vi.mocked(getScanReading).mockResolvedValue(state({ status: "ready", needs_reading: false, textless_page_count: 0, has_words: true }));
    const { container, unmount } = render(<ScanReadingStatus documentId="d1" />);
    await waitFor(() => expect(getScanReading).toHaveBeenCalled());
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
    expect(startScanReading).not.toHaveBeenCalled();
    unmount();
    vi.mocked(getScanReading).mockResolvedValue(state({ applicable: false }));
    const other = render(<ScanReadingStatus documentId="d1" />);
    await waitFor(() => expect(getScanReading).toHaveBeenCalledTimes(2));
    expect(other.container).toBeEmptyDOMElement();
  });

  it("without a key leaves the warning to the page and links to where the key is set", async () => {
    vi.mocked(getScanReading).mockResolvedValue(state({ key_available: false }));
    render(<ScanReadingStatus documentId="d1" />);
    expect(await screen.findByRole("link", { name: "Add a LandingAI key so LiTT can read this scan" })).toHaveAttribute("href", "/settings/scan-reading");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("polls while reading, then reports the end with a refresh and shows nothing more", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onRead = vi.fn();
    vi.mocked(getScanReading)
      .mockResolvedValueOnce(state({ status: "processing", needs_reading: false }))
      .mockResolvedValueOnce(state({ status: "ready", needs_reading: false, textless_page_count: 0, has_words: true }));
    render(<ScanReadingStatus documentId="d1" onRead={onRead} />);
    expect(await screen.findByText("Reading scan…")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    await waitFor(() => expect(onRead).toHaveBeenCalledWith(expect.objectContaining({ status: "ready" })));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reports a failure with its code, and \"Try again\" starts it again by hand", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(getScanReading)
      .mockResolvedValueOnce(state({ status: "processing", needs_reading: false }))
      .mockResolvedValueOnce(state({ status: "failed", error_code: "ocr_no_credits" }));
    vi.mocked(startScanReading).mockResolvedValue(state({ status: "processing", needs_reading: false }));
    render(<ScanReadingStatus documentId="d1" />);
    await screen.findByText("Reading scan…");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ code: "ocr_no_credits" }), expect.anything()),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Your LandingAI account has no credits.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(startScanReading).toHaveBeenCalledWith("d1"));
    expect(await screen.findByText("Reading scan…")).toBeInTheDocument();
  });

  it("explains a retry that the server refuses, and leaves the page as it was when the lookup fails", async () => {
    vi.mocked(getScanReading).mockResolvedValue(state({ status: "failed", error_code: "ocr_unavailable" }));
    vi.mocked(startScanReading).mockRejectedValue(Object.assign(new Error("x"), { code: "ocr_key_missing" }));
    render(<ScanReadingStatus documentId="d1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalled());

    vi.mocked(getScanReading).mockRejectedValue(new Error("down"));
    const { container } = render(<ScanReadingStatus documentId="d2" />);
    await waitFor(() => expect(getScanReading).toHaveBeenCalledWith("d2", expect.anything()));
    expect(container).toBeEmptyDOMElement();
  });

  describe("Separar expediente", () => {
    it("offers the button with a key and edit rights, and only calls onSplit when it is pressed", async () => {
      vi.mocked(getScanReading).mockResolvedValue(state({ needs_reading: false, textless_page_count: 0 }));
      const onSplit = vi.fn();
      render(<ScanReadingStatus documentId="d1" onSplit={onSplit} />);
      const button = await screen.findByRole("button", { name: "Split file…" });
      expect(onSplit).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(onSplit).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["no key", { key_available: false }],
      ["no right to edit", { can_edit: false }],
      ["a reading in progress", { status: "processing" as const }],
    ])("hides the button with %s", async (_label, patch) => {
      vi.mocked(getScanReading).mockResolvedValue(state(patch));
      render(<ScanReadingStatus documentId="d1" onSplit={vi.fn()} />);
      await waitFor(() => expect(getScanReading).toHaveBeenCalled());
      await act(async () => undefined);
      expect(screen.queryByRole("button", { name: "Split file…" })).toBeNull();
    });

    it("hides the button when the host does not offer splitting", async () => {
      vi.mocked(getScanReading).mockResolvedValue(state());
      render(<ScanReadingStatus documentId="d1" />);
      await waitFor(() => expect(getScanReading).toHaveBeenCalled());
      await act(async () => undefined);
      expect(screen.queryByRole("button", { name: "Split file…" })).toBeNull();
    });
  });
});
