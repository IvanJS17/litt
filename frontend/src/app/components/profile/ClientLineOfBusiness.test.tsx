import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientLineOfBusiness as LineOfBusiness } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import enUS from "../../../../../packages/i18n/messages/en-US.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { ClientLineOfBusiness, GIRO_MAX, MATERIAS } from "./ClientLineOfBusiness";

const mocks = vi.hoisted(() => ({
  getClientLineOfBusiness: vi.fn(),
  saveClientLineOfBusiness: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", () => ({
  getClientLineOfBusiness: mocks.getClientLineOfBusiness,
  saveClientLineOfBusiness: mocks.saveClientLineOfBusiness,
}));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: mocks.notifyError }));

const line = (over: Partial<LineOfBusiness> = {}): LineOfBusiness => ({
  retainer: true,
  can_write: true,
  giro: null,
  materias: [],
  has_law_alert_profile: false,
  captured_by: null,
  captured_at: null,
  ...over,
});
const captured = (over: Partial<LineOfBusiness> = {}) =>
  line({
    giro: "Distribución de herramienta",
    materias: ["mercantil", "fiscal"],
    has_law_alert_profile: true,
    captured_by: { user_id: "u1", name: "Ana Pérez" },
    captured_at: "2026-12-09T15:30:00Z",
    ...over,
  });

const renderBlock = () => render(<ClientLineOfBusiness projectId="p1" matterId="m1" />);
const checkboxes = () => screen.getAllByRole("checkbox");

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.getClientLineOfBusiness.mockResolvedValue(line());
});

describe("ClientLineOfBusiness", () => {
  it("lists the eleven materias of the closed list as native checkboxes with the table checkbox class", async () => {
    renderBlock();
    await screen.findByLabelText("Client's line of business");
    expect(MATERIAS).toHaveLength(11);
    expect(checkboxes().map((box) => (box.closest("label") as HTMLElement).textContent)).toEqual([
      "Criminal", "Civil", "Commercial", "Tax", "Labor", "Administrative", "Electoral", "Constitutional", "Environmental", "Health", "Education",
    ]);
    for (const box of checkboxes()) {
      expect(box).toHaveAttribute("type", "checkbox");
      expect(box).toHaveClass(...TABLE_CHECKBOX_CLASS.split(" "));
    }
    expect(screen.getByLabelText("Client's line of business")).toHaveAttribute("maxlength", String(GIRO_MAX));
  });

  it("has the same eleven codes, in the same order, in both languages", () => {
    expect(Object.keys(esMX.clientProfile.line.materia)).toEqual([...MATERIAS]);
    expect(Object.keys(enUS.clientProfile.line.materia)).toEqual([...MATERIAS]);
  });

  it("starts with nothing to save, says nothing was captured, and the Save button is quiet until something changes", async () => {
    renderBlock();
    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    expect(screen.getByText("Not captured yet.")).toBeInTheDocument();
    expect(screen.getByText("Law-change alerts need the line of business and at least one area of law.")).toBeInTheDocument();
  });

  it("saves the trimmed giro and the ticked materias in the order of the list, then shows who and when", async () => {
    const user = userEvent.setup();
    mocks.saveClientLineOfBusiness.mockResolvedValue(captured());
    renderBlock();
    await user.type(await screen.findByLabelText("Client's line of business"), "  Distribución de herramienta ");
    await user.click(screen.getByLabelText("Tax"));
    await user.click(screen.getByLabelText("Commercial"));
    // One decision per step: nothing is saved until Save, and ticking shows no alert.
    expect(mocks.saveClientLineOfBusiness).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.saveClientLineOfBusiness).toHaveBeenCalledWith("p1", "m1", {
      giro: "Distribución de herramienta",
      materias: ["mercantil", "fiscal"],
    });
    expect(await screen.findByText(/Captured by Ana Pérez on/)).toBeInTheDocument();
    expect(screen.getByText("With this the iguala is ready for law-change alerts.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("shows what is saved, and Cancel puts it back in silence", async () => {
    const user = userEvent.setup();
    mocks.getClientLineOfBusiness.mockResolvedValue(captured());
    renderBlock();
    const giro = await screen.findByLabelText("Client's line of business");
    expect(giro).toHaveValue("Distribución de herramienta");
    expect(screen.getByLabelText("Tax")).toBeChecked();
    expect(screen.getByLabelText("Labor")).not.toBeChecked();
    await user.type(giro, " y refacciones");
    await user.click(screen.getByLabelText("Tax"));
    await user.click(screen.getByLabelText("Labor"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(giro).toHaveValue("Distribución de herramienta");
    expect(screen.getByLabelText("Tax")).toBeChecked();
    expect(screen.getByLabelText("Labor")).not.toBeChecked();
    expect(mocks.saveClientLineOfBusiness).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("keeps what was typed when the save fails, and says so as a notice, not as red text", async () => {
    const user = userEvent.setup();
    mocks.saveClientLineOfBusiness.mockRejectedValue(new Error("boom"));
    renderBlock();
    await user.type(await screen.findByLabelText("Client's line of business"), "Restaurantes");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(expect.any(Error), {
        action: "The line of business and areas of law could not be saved.",
      }),
    );
    expect(screen.getByLabelText("Client's line of business")).toHaveValue("Restaurantes");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is read-only for a person who cannot write: the values, a gray line, no field and no button", async () => {
    mocks.getClientLineOfBusiness.mockResolvedValue(captured({ can_write: false }));
    renderBlock();
    const block = (await screen.findByRole("region", { name: "Line of business and areas of law" })) as HTMLElement;
    expect(within(block).getByText("Distribución de herramienta")).toBeInTheDocument();
    expect(within(block).getByText("Commercial, Tax")).toBeInTheDocument();
    expect(within(block).getByText(/Captured by Ana Pérez on/)).toBeInTheDocument();
    const gray = within(block).getByText("Read-only: a lawyer of the iguala captures it.");
    expect(gray).toHaveClass("text-gray-500");
    expect(within(block).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(block).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(block).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says «Not captured» to a reader when nothing is saved", async () => {
    mocks.getClientLineOfBusiness.mockResolvedValue(line({ can_write: false }));
    renderBlock();
    expect(await screen.findAllByText("Not captured")).toHaveLength(2);
  });

  it("gives a way to try again when it cannot be loaded, without red text", async () => {
    const user = userEvent.setup();
    mocks.getClientLineOfBusiness.mockRejectedValueOnce(new Error("down"));
    renderBlock();
    const gray = await screen.findByText("The line of business and areas of law could not be loaded.");
    expect(gray).toHaveClass("text-gray-500");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Client's line of business")).toBeInTheDocument();
  });

  it("speaks Mexican Spanish with the same codes", async () => {
    mocks.getClientLineOfBusiness.mockResolvedValue(captured());
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientLineOfBusiness projectId="p1" matterId="m1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByLabelText("Giro del cliente")).toHaveValue("Distribución de herramienta");
    expect(screen.getByRole("heading", { name: "Giro y materias" })).toBeInTheDocument();
    expect(screen.getByLabelText("Educación")).not.toBeChecked();
    expect(screen.getByLabelText("Mercantil")).toBeChecked();
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
    expect(screen.getByText(/Capturado por Ana Pérez el/)).toBeInTheDocument();
  });
});
