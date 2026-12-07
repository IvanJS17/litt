import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReviewMarkField } from "./ReviewMarkField";

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@/app/lib/mikeApi", () => ({
  getTrainingReviewMarks: mocks.get,
  setTrainingReviewMark: mocks.set,
}));

const ORG = "org-1";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ project_ids: [], request_type_ids: [] });
});

describe("ReviewMarkField", () => {
  it("says what it does, why and that it is optional, and reads where it stands", async () => {
    mocks.get.mockResolvedValue({ project_ids: ["p-1"], request_type_ids: [] });
    render(<ReviewMarkField orgId={ORG} scope="project" targetId="p-1" />);
    const toggle = await screen.findByRole("switch", { name: "Review work" });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/What it does:.*Why:.*optional/)).toBeInTheDocument();
  });

  it("shows nothing to anybody the server refuses (a pupil never sees it)", async () => {
    mocks.get.mockRejectedValue(new Error("403"));
    const { container } = render(<ReviewMarkField orgId={ORG} scope="project" targetId="p-1" />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it("saves on its own with the scope and the target, and shows what the server answered", async () => {
    mocks.set.mockResolvedValue({ marked: true });
    render(<ReviewMarkField orgId={ORG} scope="request_type" targetId="t-1" name="Contratos" />);
    const toggle = await screen.findByRole("switch", { name: "Review work: Contratos" });
    await userEvent.click(toggle);
    expect(mocks.set).toHaveBeenCalledWith(ORG, "request_type", "t-1", true);
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("stays where it was and says so quietly when saving fails (no alert)", async () => {
    mocks.set.mockRejectedValue(new Error("boom"));
    render(<ReviewMarkField orgId={ORG} scope="project" targetId="p-1" />);
    const toggle = await screen.findByRole("switch", { name: "Review work" });
    await userEvent.click(toggle);
    expect(await screen.findByRole("status")).toHaveTextContent("We could not save it. It stays as it was; try again.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toggle).not.toBeChecked();
  });
});
