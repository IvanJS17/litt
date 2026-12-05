import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RetainerPanel } from "@mike/contracts";
import { RetainerCap } from "./RetainerCap";

const mocks = vi.hoisted(() => ({ setRetainerCap: vi.fn(), notifyError: vi.fn() }));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  setRetainerCap: mocks.setRetainerCap,
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notifyError, errorCode: () => null }));

const cap = (over: Partial<RetainerPanel["cap"]> = {}): RetainerPanel["cap"] => ({ included_requests: 40, used_requests: 6, can_set: true, ...over });
const onChanged = vi.fn();
const renderCap = (value = cap()) => render(<RetainerCap projectId="project-1" matterId="matter-1" cap={value} onChanged={onChanged} />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.setRetainerCap.mockResolvedValue({ included_requests: 60, previous_requests: 40, changed: true });
});

describe("RetainerCap", () => {
  it("shows what the quarter has used of what the retainer includes, and says it is the firm's own figure", () => {
    renderCap();
    expect(screen.getByText("6 of 40 requests included this quarter")).toBeInTheDocument();
    expect(screen.getByText(/never part of the report the client receives/)).toBeInTheDocument();
  });

  it("says there is no cap, with the requests received, when none was set; and no data without a quarter's data", () => {
    const first = renderCap(cap({ included_requests: null }));
    expect(screen.getByText("No cap set. The quarter received 6 requests.")).toBeInTheDocument();
    first.unmount();
    renderCap(cap({ used_requests: null }));
    expect(screen.getByText("No data of used requests in this quarter, for a cap of 40.")).toBeInTheDocument();
  });

  it("lets the matter owner change it, within 1 to 500, and tells the panel to read it again", async () => {
    renderCap();
    const input = screen.getByLabelText("Requests included per quarter");
    expect(input).toHaveValue(40);
    expect(input).toHaveAttribute("min", "1");
    expect(input).toHaveAttribute("max", "500");
    await userEvent.clear(input);
    await userEvent.type(input, "60");
    await userEvent.click(screen.getByRole("button", { name: "Save cap" }));
    expect(mocks.setRetainerCap).toHaveBeenCalledWith("project-1", "matter-1", 60);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it.each([["0"], ["501"], ["2.5"], ["-4"], [""]])("does not send %j: it says why, in place", async (typed) => {
    renderCap();
    const input = screen.getByLabelText("Requests included per quarter");
    await userEvent.clear(input);
    if (typed) await userEvent.type(input, typed);
    await userEvent.click(screen.getByRole("button", { name: "Save cap" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole number from 1 to 500.");
    expect(mocks.setRetainerCap).not.toHaveBeenCalled();
  });

  it("clears the cap, and offers it only when there is one", async () => {
    const first = renderCap(cap({ included_requests: null }));
    expect(screen.queryByRole("button", { name: "Remove cap" })).not.toBeInTheDocument();
    first.unmount();
    renderCap();
    await userEvent.click(screen.getByRole("button", { name: "Remove cap" }));
    expect(mocks.setRetainerCap).toHaveBeenCalledWith("project-1", "matter-1", null);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("gives an editor the figure and no form: only the matter owner changes it", () => {
    renderCap(cap({ can_set: false }));
    expect(screen.getByText("6 of 40 requests included this quarter")).toBeInTheDocument();
    expect(screen.queryByLabelText("Requests included per quarter")).not.toBeInTheDocument();
    expect(screen.getByText("Only the matter owner changes the cap.")).toBeInTheDocument();
  });

  it("reports a failed save and does not claim it was saved", async () => {
    mocks.setRetainerCap.mockRejectedValue(new Error("boom"));
    renderCap();
    await userEvent.click(screen.getByRole("button", { name: "Save cap" }));
    expect(mocks.notifyError).toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });
});
