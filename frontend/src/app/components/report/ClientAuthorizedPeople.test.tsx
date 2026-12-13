import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClientAuthorizedPeople as PeopleList, ClientAuthorizedPerson } from "@mike/contracts";
import esMX from "../../../../../packages/i18n/messages/es-MX.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { ClientAuthorizedPeople } from "./ClientAuthorizedPeople";

const mocks = vi.hoisted(() => ({
  getClientAuthorizedPeople: vi.fn(),
  addClientAuthorizedPerson: vi.fn(),
  removeClientAuthorizedPerson: vi.fn(),
  reconfirmClientAuthorizedPerson: vi.fn(),
  inviteClientAuthorizedPerson: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getClientAuthorizedPeople: mocks.getClientAuthorizedPeople,
  addClientAuthorizedPerson: mocks.addClientAuthorizedPerson,
  removeClientAuthorizedPerson: mocks.removeClientAuthorizedPerson,
  reconfirmClientAuthorizedPerson: mocks.reconfirmClientAuthorizedPerson,
  inviteClientAuthorizedPerson: mocks.inviteClientAuthorizedPerson,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const person = (over: Partial<ClientAuthorizedPerson> = {}): ClientAuthorizedPerson => ({
  person_id: "p1",
  name: "Ana Pérez",
  role_title: "Directora jurídica",
  phone_last4: "5678",
  email: null,
  invitation: { status: "none", sent_at: null, expires_at: null },
  status: "active",
  added_by: "u1",
  added_by_name: "Elena Editora",
  added_at: "2026-12-12T18:00:00Z",
  confirmed_by: "u1",
  confirmed_by_name: "Elena Editora",
  confirmed_at: "2026-12-12T18:00:00Z",
  expires_at: "2027-12-12T18:00:00Z",
  ...over,
});
const list = (over: Partial<PeopleList> = {}): PeopleList => ({
  retainer: true,
  can_write: true,
  people: [person()],
  client_accounts: { enabled: true, mail_available: true },
  ...over,
});
const renderSection = () => render(<ClientAuthorizedPeople projectId="project-1" />);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getClientAuthorizedPeople.mockResolvedValue(list());
  mocks.addClientAuthorizedPerson.mockResolvedValue(person({ person_id: "p2" }));
  mocks.removeClientAuthorizedPerson.mockResolvedValue({ person_id: "p1", removed: true, changed: true });
  mocks.reconfirmClientAuthorizedPerson.mockResolvedValue(person());
  mocks.inviteClientAuthorizedPerson.mockResolvedValue({ person_id: "p1", status: "sent", sent_at: "2026-12-13T18:00:00Z", expires_at: "2026-12-16T18:00:00Z" });
});

describe("ClientAuthorizedPeople", () => {
  it("shows a loading state, then each person with the last four digits only, who authorized and when it ends", async () => {
    let resolve!: (value: PeopleList) => void;
    mocks.getClientAuthorizedPeople.mockReturnValue(new Promise((done) => (resolve = done)));
    renderSection();
    expect(screen.getByLabelText("Loading \"Who can ask\"")).toHaveAttribute("aria-busy", "true");
    resolve(list());
    expect(await screen.findByRole("heading", { name: "Who can ask", level: 2 })).toBeInTheDocument();
    expect(screen.getByText("Ana Pérez")).toBeInTheDocument();
    expect(screen.getByText(/Directora jurídica/)).toBeInTheDocument();
    expect(screen.getByText("WhatsApp •••• 5678")).toBeInTheDocument();
    expect(screen.getByText("Authorized by Elena Editora on Dec 12, 2026")).toBeInTheDocument();
    expect(screen.getByText("Expires on Dec 12, 2027")).toBeInTheDocument();
    expect(mocks.getClientAuthorizedPeople).toHaveBeenCalledWith("project-1");
  });

  it("says plainly when nobody is authorized yet", async () => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [] }));
    renderSection();
    expect(await screen.findByText("Nobody can ask yet")).toBeInTheDocument();
  });

  it("an expired person is shown as expired, with Reconfirm as the main action; one click reconfirms and says so once", async () => {
    const user = userEvent.setup();
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [person({ status: "expired", expires_at: "2026-11-01T18:00:00Z" })] }));
    renderSection();
    expect(await screen.findByText(/Expired on Nov 1, 2026: cannot ask until you reconfirm/)).toBeInTheDocument();
    mocks.getClientAuthorizedPeople.mockResolvedValue(list());
    await user.click(screen.getByRole("button", { name: "Reconfirm" }));
    await waitFor(() => expect(mocks.reconfirmClientAuthorizedPerson).toHaveBeenCalledWith("project-1", "p1"));
    expect(await screen.findByText("Expires on Dec 12, 2027")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Ana Pérez is authorized for another 12 months.");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Who can ask" })).toHaveFocus());
  });

  it("removing reloads the list at once, says so once and puts focus on the heading", async () => {
    const user = userEvent.setup();
    renderSection();
    const remove = await screen.findByRole("button", { name: "Remove Ana Pérez" });
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [] }));
    await user.click(remove);
    await waitFor(() => expect(mocks.removeClientAuthorizedPerson).toHaveBeenCalledWith("project-1", "p1"));
    expect(await screen.findByText("Nobody can ask yet")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Ana Pérez can no longer ask.");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Who can ask" })).toHaveFocus());
  });

  it("adds a person with name, position and number as typed, empties the form and says so once", async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText("Ana Pérez");
    expect(screen.getByRole("button", { name: "Authorize" })).toBeDisabled();
    await user.type(screen.getByLabelText("Name"), "  Beto Ruiz ");
    await user.type(screen.getByLabelText("WhatsApp number"), "+52 1 55 9999 0000");
    await user.type(screen.getByLabelText("Position (optional)"), "Compras");
    await user.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() =>
      expect(mocks.addClientAuthorizedPerson).toHaveBeenCalledWith("project-1", { name: "Beto Ruiz", role_title: "Compras", whatsapp_number: "+52 1 55 9999 0000", email: null }),
    );
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue(""));
    expect(screen.getByLabelText("WhatsApp number")).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("The person is authorized for 12 months.");
  });

  it("an empty position is sent as none", async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText("Ana Pérez");
    await user.type(screen.getByLabelText("Name"), "Beto");
    await user.type(screen.getByLabelText("WhatsApp number"), "5599990000");
    await user.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(mocks.addClientAuthorizedPerson).toHaveBeenCalledWith("project-1", { name: "Beto", role_title: null, whatsapp_number: "5599990000", email: null }));
  });

  it.each([
    ["client_person_number_invalid", "That number is not valid."],
    ["client_person_duplicate", "That number is already on the list."],
    ["client_people_limit", "The list has reached 50 people."],
  ])("%s is said next to the number, keeps what was typed, and is not reported twice", async (code, text) => {
    const user = userEvent.setup();
    mocks.addClientAuthorizedPerson.mockRejectedValue(Object.assign(new Error("x"), { status: 400, code }));
    renderSection();
    await screen.findByText("Ana Pérez");
    await user.type(screen.getByLabelText("Name"), "Beto");
    await user.type(screen.getByLabelText("WhatsApp number"), "123");
    await user.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.getByLabelText("WhatsApp number")).toHaveValue("123");
    expect(screen.getByLabelText("WhatsApp number")).toHaveAttribute("aria-invalid", "true");
    expect(mocks.notifyError).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("WhatsApp number"), "4");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("any other failure is reported once through the notifier, with no detail on the page", async () => {
    const user = userEvent.setup();
    mocks.addClientAuthorizedPerson.mockRejectedValue(Object.assign(new Error("secret db detail"), { status: 500 }));
    mocks.removeClientAuthorizedPerson.mockRejectedValue(Object.assign(new Error("secret db detail"), { status: 500 }));
    renderSection();
    await screen.findByText("Ana Pérez");
    await user.click(screen.getByRole("button", { name: "Remove Ana Pérez" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Couldn't remove the person." });
    expect(screen.getByText("Ana Pérez")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name"), "Beto");
    await user.type(screen.getByLabelText("WhatsApp number"), "5599990000");
    await user.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(2));
    expect(mocks.notifyError.mock.calls[1][1]).toMatchObject({ action: "Couldn't authorize the person." });
    expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Beto");
  });

  it("a reader who may not change it sees the people and no form or action", async () => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ can_write: false }));
    renderSection();
    await screen.findByText("Ana Pérez");
    expect(screen.getByText(/Only the matter's owners and editors, or a firm administrator.*authorize people/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("WhatsApp number")).not.toBeInTheDocument();
  });

  it("is not shown to a person in training nor in a matter that is not a retainer", async () => {
    mocks.getClientAuthorizedPeople.mockRejectedValue(Object.assign(new Error("no"), { status: 403, code: "client_library_trainee" }));
    const first = renderSection();
    await waitFor(() => expect(mocks.getClientAuthorizedPeople).toHaveBeenCalled());
    expect(first.container).toBeEmptyDOMElement();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    first.unmount();
    mocks.getClientAuthorizedPeople.mockResolvedValue({ retainer: false, can_write: false, people: [], client_accounts: { enabled: false, mail_available: false } });
    const second = renderSection();
    await waitFor(() => expect(mocks.getClientAuthorizedPeople).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(second.container).toBeEmptyDOMElement());
  });

  it("a failed load shows one retry", async () => {
    const user = userEvent.setup();
    mocks.getClientAuthorizedPeople.mockRejectedValueOnce(Object.assign(new Error("x"), { status: 500 }));
    renderSection();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load \"Who can ask\".");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Ana Pérez")).toBeInTheDocument();
  });

  it("reads in Spanish", async () => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [person({ status: "expired", expires_at: "2026-11-01T18:00:00Z" }), person({ person_id: "p3", name: "Beto" })] }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientAuthorizedPeople projectId="project-1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Quién puede preguntar", level: 2 })).toBeInTheDocument();
    expect(screen.getAllByText("WhatsApp •••• 5678")).toHaveLength(2);
    expect(screen.getByText(/Venció el .*2026: no puede preguntar hasta que la reconfirmes/)).toBeInTheDocument();
    expect(screen.getByText(/Vence el/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Reconfirmar" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Quitar a Beto" })).toBeInTheDocument();
    expect(within(screen.getByRole("form", { name: "Autorizar a una persona" })).getByLabelText("Número de WhatsApp")).toBeInTheDocument();
  });
});

describe("ClientAuthorizedPeople: email and the invitation to the portal", () => {
  const withEmail = (over: Partial<ClientAuthorizedPerson> = {}) => person({ email: "ana@cliente.example", ...over });

  it("shows the email and says, per person, that they are not invited yet; a person with no email says they cannot be invited", async () => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [withEmail(), person({ person_id: "p2", name: "Beto", phone_last4: null })] }));
    renderSection();
    expect(await screen.findByText("Email: ana@cliente.example")).toBeInTheDocument();
    expect(screen.getByText("Not invited to the portal")).toBeInTheDocument();
    expect(screen.getByText("No email: cannot be invited to the portal")).toBeInTheDocument();
    expect(screen.getByText("No WhatsApp number: this person cannot ask by WhatsApp")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invite Ana Pérez to the portal" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Invite Beto/ })).not.toBeInTheDocument();
  });

  it("invites with one click, says so once with the address, reloads and puts focus on the heading", async () => {
    const user = userEvent.setup();
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [withEmail()] }));
    renderSection();
    const invite = await screen.findByRole("button", { name: "Invite Ana Pérez to the portal" });
    mocks.getClientAuthorizedPeople.mockResolvedValue(
      list({ people: [withEmail({ invitation: { status: "sent", sent_at: "2026-12-13T18:00:00Z", expires_at: "2026-12-16T18:00:00Z" } })] }),
    );
    await user.click(invite);
    await waitFor(() => expect(mocks.inviteClientAuthorizedPerson).toHaveBeenCalledWith("project-1", "p1"));
    expect(await screen.findByText(/Invitation sent on .*2026.*; expires on .*2026/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Invitation sent to ana@cliente.example.");
    expect(screen.getByRole("button", { name: "Resend the invitation to Ana Pérez" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Who can ask" })).toHaveFocus());
  });

  it.each([
    ["expired", { status: "expired", sent_at: "2026-12-01T18:00:00Z", expires_at: "2026-12-04T18:00:00Z" }, /The invitation expired on .*2026/, "Resend the invitation to Ana Pérez"],
    ["used", { status: "used", sent_at: "2026-12-01T18:00:00Z", expires_at: "2026-12-04T18:00:00Z" }, "The invitation was already used", "Invite Ana Pérez to the portal"],
    ["closed", { status: "closed", sent_at: null, expires_at: null }, "Account closed", "Invite Ana Pérez to the portal"],
  ] as const)("says the state «%s» on the person's row", async (_name, invitation, line, button) => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [withEmail({ invitation })] }));
    renderSection();
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: button })).toBeInTheDocument();
  });

  it.each([
    ["the firm's switch is off", { client_accounts: { enabled: false, mail_available: true } }, {}, /Client accounts are off for this firm/],
    ["no email can be sent", { client_accounts: { enabled: true, mail_available: false } }, {}, /cannot send invitation emails yet/],
    ["the authorization is over", {}, { status: "expired" as const }, /Reconfirm the person to be able to invite them/],
    ["the account is closed", {}, { invitation: { status: "closed" as const, sent_at: null, expires_at: null } }, /account is closed/],
  ])("disables «Invite to the portal» and says why when %s", async (_name, listOver, personOver, reason) => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [withEmail(personOver)], ...listOver }));
    renderSection();
    const invite = await screen.findByRole("button", { name: /Invite Ana Pérez to the portal/ });
    expect(invite).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(invite).toHaveAttribute("aria-describedby", screen.getByText(reason).id);
  });

  it("a reader who may not change the list sees the state and no invitation button", async () => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ can_write: false, people: [withEmail()] }));
    renderSection();
    expect(await screen.findByText("Not invited to the portal")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Invite/ })).not.toBeInTheDocument();
  });

  it("a failure to invite goes through the notifier once, with the way to retry, and no detail on the page", async () => {
    const user = userEvent.setup();
    mocks.inviteClientAuthorizedPerson.mockRejectedValue(Object.assign(new Error("smtp secret"), { status: 409, code: "client_invitation_mail_failed" }));
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [withEmail()] }));
    renderSection();
    await user.click(await screen.findByRole("button", { name: "Invite Ana Pérez to the portal" }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(1));
    expect(mocks.notifyError.mock.calls[0][1]).toMatchObject({ action: "Could not send the invitation.", onRetry: expect.any(Function) });
    expect(screen.queryByText(/smtp secret/)).not.toBeInTheDocument();
  });

  it("adds a person with an email only: the number is not required, and one of the two is", async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText("Ana Pérez");
    await user.type(screen.getByLabelText("Name"), "Carla");
    expect(screen.getByRole("button", { name: "Authorize" })).toBeDisabled();
    await user.type(screen.getByLabelText("Email"), "carla@cliente.example");
    await user.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() =>
      expect(mocks.addClientAuthorizedPerson).toHaveBeenCalledWith("project-1", { name: "Carla", role_title: null, whatsapp_number: null, email: "carla@cliente.example" }),
    );
    await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue(""));
  });

  it.each([
    ["client_person_email_invalid", "That email is not valid."],
    ["client_person_email_duplicate", "That email is already on the list."],
    ["client_person_contact_required", "Type a WhatsApp number, an email, or both."],
  ])("%s is said in the form and kept out of the notifier", async (code, text) => {
    const user = userEvent.setup();
    mocks.addClientAuthorizedPerson.mockRejectedValue(Object.assign(new Error("x"), { status: 400, code }));
    renderSection();
    await screen.findByText("Ana Pérez");
    await user.type(screen.getByLabelText("Name"), "Carla");
    await user.type(screen.getByLabelText("Email"), "carla@x");
    await user.click(screen.getByRole("button", { name: "Authorize" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("reads in Spanish", async () => {
    mocks.getClientAuthorizedPeople.mockResolvedValue(list({ people: [withEmail(), withEmail({ person_id: "p2", name: "Beto", invitation: { status: "sent", sent_at: "2026-12-13T18:00:00Z", expires_at: "2026-12-16T18:00:00Z" } })] }));
    render(
      <IntlClientProvider locale="es-MX" messages={esMX as never}>
        <ClientAuthorizedPeople projectId="project-1" />
      </IntlClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Invitar a Ana Pérez al portal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reenviar invitación a Beto" })).toBeInTheDocument();
    expect(screen.getByText("Sin invitar al portal")).toBeInTheDocument();
    expect(screen.getByText(/Invitación enviada el .*2026.*; vence el .*2026/)).toBeInTheDocument();
    expect(screen.getAllByText("Correo: ana@cliente.example")).toHaveLength(2);
    expect(within(screen.getByRole("form", { name: "Autorizar a una persona" })).getByLabelText("Correo electrónico")).toBeInTheDocument();
  });
});
