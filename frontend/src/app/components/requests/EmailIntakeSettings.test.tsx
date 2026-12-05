import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MikeApiError } from "@/app/lib/mikeApi";
import { EmailIntakeSettings } from "./EmailIntakeSettings";

const mocks = vi.hoisted(() => ({
  getEmailIntakeSettings: vi.fn(),
  listEmailIntakeMatters: vi.fn(),
  getEmailIntakeInbox: vi.fn(),
  testEmailIntakeMailbox: vi.fn(),
  connectEmailIntakeMailbox: vi.fn(),
  disconnectEmailIntakeMailbox: vi.fn(),
  addEmailIntakeRule: vi.fn(),
  deleteEmailIntakeRule: vi.fn(),
  assignEmailIntakeMessage: vi.fn(),
  discardEmailIntakeMessage: vi.fn(),
  setEmailIntakeRuleDirect: vi.fn(),
  listEmailIntakeAuthorizations: vi.fn(),
  authorizeEmailIntakeMember: vi.fn(),
  revokeEmailIntakeMember: vi.fn(),
  listOrgMembers: vi.fn(),
  getEmailIntakePersonal: vi.fn(),
  getEmailIntakePersonalInbox: vi.fn(),
  connectEmailIntakePersonalMailbox: vi.fn(),
  addEmailIntakePersonalRule: vi.fn(),
  notifyError: vi.fn(),
  getOrgModelDefaults: vi.fn(),
}));
vi.mock("@/app/lib/mikeApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/mikeApi")>()),
  getEmailIntakeSettings: mocks.getEmailIntakeSettings,
  listEmailIntakeMatters: mocks.listEmailIntakeMatters,
  getEmailIntakeInbox: mocks.getEmailIntakeInbox,
  testEmailIntakeMailbox: mocks.testEmailIntakeMailbox,
  connectEmailIntakeMailbox: mocks.connectEmailIntakeMailbox,
  disconnectEmailIntakeMailbox: mocks.disconnectEmailIntakeMailbox,
  addEmailIntakeRule: mocks.addEmailIntakeRule,
  deleteEmailIntakeRule: mocks.deleteEmailIntakeRule,
  assignEmailIntakeMessage: mocks.assignEmailIntakeMessage,
  discardEmailIntakeMessage: mocks.discardEmailIntakeMessage,
  setEmailIntakeRuleDirect: mocks.setEmailIntakeRuleDirect,
  listEmailIntakeAuthorizations: mocks.listEmailIntakeAuthorizations,
  authorizeEmailIntakeMember: mocks.authorizeEmailIntakeMember,
  revokeEmailIntakeMember: mocks.revokeEmailIntakeMember,
  listOrgMembers: mocks.listOrgMembers,
  getEmailIntakePersonal: mocks.getEmailIntakePersonal,
  getEmailIntakePersonalInbox: mocks.getEmailIntakePersonalInbox,
  connectEmailIntakePersonalMailbox: mocks.connectEmailIntakePersonalMailbox,
  addEmailIntakePersonalRule: mocks.addEmailIntakePersonalRule,
  getOrgModelDefaults: mocks.getOrgModelDefaults,
}));
vi.mock("@/app/components/popups/MfaVerificationPopup", () => ({
  MfaVerificationPopup: ({ open, onVerified }: { open: boolean; onVerified: () => void }) =>
    open ? (
      <button type="button" onClick={onVerified}>
        Verify MFA
      </button>
    ) : null,
}));
vi.mock("@/app/lib/userFacingError", () => ({
  notifyError: mocks.notifyError,
  errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null,
}));

const MATTER = { matter_id: "m-1", project_id: "p-1", name: "Iguala Acme" };
const MAILBOX = {
  host: "imap.firm.mx",
  port: 993,
  security: "tls",
  username: "solicitudes@firm.mx",
  authserv_id: "firm.mx",
  status: "active",
  last_error: null,
  last_polled_at: "2026-12-04T16:00:00Z",
  connected_at: "2026-12-04T15:00:00Z",
};
const MESSAGE = { id: "msg-1", from_address: "ana@client.com", subject: "Revisar contrato", received_at: "2026-12-04T15:30:00Z", sender_verified: false, failure_code: null, attachment_names: ["contrato.pdf"], suggested: null };

const MEMBERS = [
  { id: "om-1", user_id: "u-ana", role: "member", email: "ana@firm.mx", display_name: "Ana Pérez" },
  { id: "om-2", user_id: "u-luis", role: "member", email: "luis@firm.mx", display_name: null },
];

function load({ mailbox = null as object | null, rules = [] as object[], messages = [] as object[], matters = [MATTER], authorized = [] as string[] } = {}) {
  mocks.getEmailIntakeSettings.mockResolvedValue({ mailbox, rules });
  mocks.listEmailIntakeMatters.mockResolvedValue(matters);
  mocks.getEmailIntakeInbox.mockResolvedValue({ messages, delivering: 0 });
  mocks.listOrgMembers.mockResolvedValue(MEMBERS);
  mocks.listEmailIntakeAuthorizations.mockResolvedValue({ user_ids: authorized });
}

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("IMAP server"), "imap.firm.mx");
  await user.type(screen.getByLabelText("User"), "solicitudes@firm.mx");
  await user.type(screen.getByLabelText("App password"), "app pass 1234");
}

beforeEach(() => {
  vi.clearAllMocks();
  load();
  mocks.getOrgModelDefaults.mockResolvedValue({ donna_model: "claude-sonnet-5-5", donna_status: "ready" });
});

describe("EmailIntakeSettings", () => {
  it("says what LiTT reads, that Donna does not read email waiting for review, and that it never replies", async () => {
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/Connect a mailbox dedicated to receiving requests/)).toBeInTheDocument();
    expect(screen.getByText(/neither Donna nor any AI provider reads it/)).toBeInTheDocument();
    expect(screen.getByText(/LiTT never replies/)).toBeInTheDocument();
    expect(screen.getByText(/reads only the inbox/)).toBeInTheDocument();
    expect(screen.getByText(/stays "To review" until a person discards it/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/30 days/);
    expect(screen.queryByLabelText("Folder")).not.toBeInTheDocument();
  });

  it("shows the load error in the section when the settings cannot be read", async () => {
    mocks.getEmailIntakeSettings.mockRejectedValue(new Error("boom"));
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the requests mailbox.");
    expect(mocks.notifyError).toHaveBeenCalled();
  });

  it("tests the connection to the inbox with the trusted mail system the person typed", async () => {
    mocks.testEmailIntakeMailbox.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    await screen.findByLabelText("IMAP server");
    await fillForm(user);
    await user.type(screen.getByLabelText("Trusted mail system"), "mx.google.com");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() =>
      expect(mocks.testEmailIntakeMailbox).toHaveBeenCalledWith("org-1", {
        host: "imap.firm.mx",
        port: 993,
        security: "tls",
        username: "solicitudes@firm.mx",
        password: "app pass 1234",
        authserv_id: "mx.google.com",
      }),
    );
    expect(await screen.findByText("The connection to the inbox works.")).toBeInTheDocument();
  });

  it("connects, empties the password field and shows the mailbox without any password", async () => {
    mocks.connectEmailIntakeMailbox.mockResolvedValue(MAILBOX);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    await screen.findByLabelText("IMAP server");
    await fillForm(user);
    load({ mailbox: MAILBOX });
    await user.click(screen.getByRole("button", { name: "Connect mailbox" }));
    expect(await screen.findByText("Connected: solicitudes@firm.mx at imap.firm.mx, inbox only.")).toBeInTheDocument();
    expect(screen.getByText("Trusted mail system: firm.mx.")).toBeInTheDocument();
    expect(screen.getByLabelText("App password")).toHaveValue("");
    expect(document.body.textContent).not.toContain("app pass 1234");
  });

  it("never offers an unencrypted connection", async () => {
    render(<EmailIntakeSettings orgId="org-1" />);
    const security = await screen.findByRole("combobox", { name: "Encryption" });
    expect(within(security).getAllByRole("option").map((option) => option.textContent)).toEqual(["TLS (recommended, port 993)", "STARTTLS (port 143)"]);
  });

  it("explains a refused password in a sentence, not the server's words", async () => {
    mocks.testEmailIntakeMailbox.mockRejectedValue(Object.assign(new Error("x"), { code: "email_intake_auth_failed" }));
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    await screen.findByLabelText("IMAP server");
    await fillForm(user);
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The mail server refused the user or the password.");
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("shows why a mailbox does not work, and disconnects it", async () => {
    load({ mailbox: { ...MAILBOX, status: "error", last_error: "auth" } });
    mocks.disconnectEmailIntakeMailbox.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("It is not working: the server refused the user or the password.")).toBeInTheDocument();
    expect(screen.getByText(/deletes the stored password/)).toBeInTheDocument();
    load();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(mocks.disconnectEmailIntakeMailbox).toHaveBeenCalledWith("org-1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument());
  });

  it("asks for the second factor when the server does, then repeats the action once it is verified", async () => {
    mocks.disconnectEmailIntakeMailbox
      .mockRejectedValueOnce(new MikeApiError({ message: "mfa", status: 403, code: "mfa_verification_required" }))
      .mockResolvedValueOnce(undefined);
    load({ mailbox: MAILBOX });
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
    await waitFor(() => expect(mocks.disconnectEmailIntakeMailbox).toHaveBeenCalledTimes(2));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("adds a rule for a domain to a matter, and removes one", async () => {
    load({ rules: [{ id: "r-1", kind: "domain", pattern: "client.com", project_id: "p-1", matter_id: "m-1", matter_name: "Iguala Acme", created_at: "x" }] });
    mocks.addEmailIntakeRule.mockResolvedValue({});
    mocks.deleteEmailIntakeRule.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/Domain client\.com/)).toHaveTextContent("Iguala Acme");
    await user.type(screen.getByLabelText("Domain or address"), "beta.com");
    await user.selectOptions(screen.getByLabelText("Matter"), "m-1");
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    await waitFor(() => expect(mocks.addEmailIntakeRule).toHaveBeenCalledWith("org-1", { kind: "domain", pattern: "beta.com", project_id: "p-1", matter_id: "m-1" }));
    await user.click(screen.getByRole("button", { name: "Remove the rule for client.com" }));
    await waitFor(() => expect(mocks.deleteEmailIntakeRule).toHaveBeenCalledWith("org-1", "r-1"));
  });

  it("does not offer a rule when the person has no matter to send email to", async () => {
    load({ matters: [] });
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/you need a private retainer matter/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add rule" })).not.toBeInTheDocument();
  });

  it("lists the email waiting for review with attachment names and no body, accepts one in a chosen matter and discards another", async () => {
    load({ messages: [MESSAGE, { ...MESSAGE, id: "msg-2", subject: "Otro", sender_verified: true, attachment_names: [] }] });
    mocks.assignEmailIntakeMessage.mockResolvedValue(undefined);
    mocks.discardEmailIntakeMessage.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("Revisar contrato")).toBeInTheDocument();
    expect(screen.getByText("Attachments: contrato.pdf")).toBeInTheDocument();
    expect(screen.getAllByText("The mail system did not verify this sender.")).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText('Matter for "Revisar contrato"'), "m-1");
    await user.click(screen.getAllByRole("button", { name: "Accept into the chosen matter" })[0]!);
    await waitFor(() => expect(mocks.assignEmailIntakeMessage).toHaveBeenCalledWith("org-1", "msg-1", { project_id: "p-1", matter_id: "m-1" }));
    await user.click(screen.getByRole("button", { name: 'Discard "Otro"' }));
    await waitFor(() => expect(mocks.discardEmailIntakeMessage).toHaveBeenCalledWith("org-1", "msg-2"));
  });

  it("a rule only pre-selects: one click accepts into the suggested matter, and the person may choose another", async () => {
    load({ messages: [{ ...MESSAGE, sender_verified: true, suggested: MATTER }] });
    mocks.assignEmailIntakeMessage.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("Suggested by a rule: Iguala Acme")).toBeInTheDocument();
    expect(mocks.assignEmailIntakeMessage).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: 'Accept "Revisar contrato" into Iguala Acme' }));
    await waitFor(() => expect(mocks.assignEmailIntakeMessage).toHaveBeenCalledWith("org-1", "msg-1", { project_id: "p-1", matter_id: "m-1" }));
  });

  it("says why a message came back for review", async () => {
    load({ messages: [{ ...MESSAGE, failure_code: "access_denied" }] });
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("It came back for review: you can no longer edit that matter.")).toBeInTheDocument();
  });

  it("says so when nothing waits for review", async () => {
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("There is no email waiting for review.")).toBeInTheDocument();
  });
});

const RULE = { id: "r-1", kind: "domain", pattern: "client.com", project_id: "p-1", matter_id: "m-1", matter_name: "Iguala Acme", direct: false, created_at: "2026-12-04T15:00:00Z" };

describe("EmailIntakeSettings: the owner's decisions", () => {
  it("says that a verified sender's rule may send directly to Donna, without a lawyer's acceptance, and that anything else stays «To review»", async () => {
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/goes to Donna without a lawyer's acceptance/)).toBeInTheDocument();
    expect(screen.getByText(/Email that matches no direct rule stays "To review"/)).toBeInTheDocument();
    expect(screen.getByText(/request made by the person who created the rule/)).toBeInTheDocument();
  });

  it("turns the direct switch of a rule on (off by default), asking the second factor when the server does", async () => {
    load({ rules: [RULE] });
    mocks.setEmailIntakeRuleDirect
      .mockRejectedValueOnce(new MikeApiError({ message: "mfa", status: 403, code: "mfa_verification_required" }))
      .mockResolvedValue({ id: "r-1", direct: true });
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    const box = await screen.findByRole("checkbox", { name: "Send email from client.com directly to Donna" });
    expect(box).not.toBeChecked();
    await user.click(box);
    await user.click(await screen.findByRole("button", { name: "Verify MFA" }));
    await waitFor(() => expect(mocks.setEmailIntakeRuleDirect).toHaveBeenCalledTimes(2));
    expect(mocks.setEmailIntakeRuleDirect).toHaveBeenLastCalledWith("org-1", "r-1", true);
  });

  it("shows a rule that is already direct as checked", async () => {
    load({ rules: [{ ...RULE, direct: true }] });
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByRole("checkbox", { name: "Send email from client.com directly to Donna" })).toBeChecked();
  });

  it("tells the owner, in one line with a link, when a direct rule is on and Donna has no model or no firm key", async () => {
    load({ rules: [{ ...RULE, direct: true }] });
    mocks.getOrgModelDefaults.mockResolvedValue({ donna_model: null, donna_status: "no_model" });
    const first = render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/needs a «Donna model» and none is set/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Choose the model" })).toHaveAttribute("href", expect.stringContaining("models-search"));
    first.unmount();
    mocks.getOrgModelDefaults.mockResolvedValue({ donna_model: "claude-sonnet-5-5", donna_status: "no_key" });
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/has no key of the firm's own/)).toBeInTheDocument();
  });

  it("says nothing about Donna's model when no rule is direct, or when the model and key are set", async () => {
    mocks.getOrgModelDefaults.mockResolvedValue({ donna_model: null, donna_status: "no_model" });
    const first = render(<EmailIntakeSettings orgId="org-1" />);
    await screen.findByText(/Connect a mailbox dedicated to receiving requests/);
    await waitFor(() => expect(mocks.getOrgModelDefaults).toHaveBeenCalled());
    expect(screen.queryByText(/Donna model/)).toBeNull();
    first.unmount();
    load({ rules: [{ ...RULE, direct: true }] });
    mocks.getOrgModelDefaults.mockResolvedValue({ donna_model: "claude-sonnet-5-5", donna_status: "ready" });
    render(<EmailIntakeSettings orgId="org-1" />);
    await screen.findByRole("checkbox", { name: "Send email from client.com directly to Donna" });
    await waitFor(() => expect(mocks.getOrgModelDefaults).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Donna model/)).toBeNull();
  });

  it("lists the members, authorizes one and revokes another for a personal mailbox", async () => {
    load({ authorized: ["u-luis"] });
    mocks.authorizeEmailIntakeMember.mockResolvedValue(undefined);
    mocks.revokeEmailIntakeMember.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("luis@firm.mx · allowed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Allow Ana Pérez a personal mailbox" }));
    await waitFor(() => expect(mocks.authorizeEmailIntakeMember).toHaveBeenCalledWith("org-1", "u-ana"));
    await user.click(screen.getByRole("button", { name: "Revoke the personal mailbox of luis@firm.mx" }));
    await waitFor(() => expect(mocks.revokeEmailIntakeMember).toHaveBeenCalledWith("org-1", "u-luis"));
    expect(screen.getByText(/Revoking disconnects the person's mailbox and deletes its stored password/)).toBeInTheDocument();
  });

  it("explains in a sentence that a pupil cannot be allowed", async () => {
    mocks.authorizeEmailIntakeMember.mockRejectedValue(Object.assign(new Error("x"), { code: "email_intake_pupil_not_allowed" }));
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Allow Ana Pérez a personal mailbox" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A pupil cannot be allowed a personal mailbox.");
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("fills in the trusted mail system by itself for known providers and keeps the manual field in Advanced", async () => {
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText(/filled in automatically when the server is Gmail or Google Workspace \(mx\.google\.com\) or Zoho/)).toBeInTheDocument();
    expect(screen.getByText(/Microsoft 365 does not put a name in its verification results/)).toBeInTheDocument();
    const advanced = screen.getByText("Advanced").closest("details")!;
    expect(within(advanced).getByLabelText("Trusted mail system")).toBeInTheDocument();
  });

  it("shows a human sentence for a Microsoft 365 mailbox, never the raw sentinel it stores", async () => {
    load({ mailbox: { ...MAILBOX, host: "outlook.office365.com", authserv_id: "unverifiable.invalid" } });
    render(<EmailIntakeSettings orgId="org-1" />);
    expect(await screen.findByText("Microsoft 365: no verification name.")).toBeInTheDocument();
    expect(screen.queryByText(/unverifiable\.invalid/)).not.toBeInTheDocument();
  });
});

describe("EmailIntakeSettings: a member's personal mailbox", () => {
  const personalLoad = (extra: Record<string, unknown> = {}) => {
    mocks.getEmailIntakePersonal.mockResolvedValue({ mailbox: null, rules: [], matters: [MATTER], ...extra });
    mocks.getEmailIntakePersonalInbox.mockResolvedValue({ messages: [], delivering: 0 });
  };

  it("shows nothing at all, and no error, to a member nobody authorized", async () => {
    mocks.getEmailIntakePersonal.mockRejectedValue(Object.assign(new Error("x"), { code: "email_intake_personal_not_authorized" }));
    mocks.getEmailIntakePersonalInbox.mockRejectedValue(Object.assign(new Error("x"), { code: "email_intake_personal_not_authorized" }));
    const { container } = render(<EmailIntakeSettings orgId="org-1" personal />);
    await waitFor(() => expect(mocks.getEmailIntakePersonal).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("says that only mail from a sender the person's rules name is recorded and that the rest is never recorded or read", async () => {
    personalLoad();
    render(<EmailIntakeSettings orgId="org-1" personal />);
    expect(await screen.findByRole("heading", { name: "My mailbox" })).toBeInTheDocument();
    expect(screen.getByText(/Every other email is never recorded or read: not even its sender or subject is kept/)).toBeInTheDocument();
    expect(screen.getByText(/If an owner or admin revokes your permission, the mailbox is disconnected and its password deleted/)).toBeInTheDocument();
  });

  it("connects the person's own mailbox through the personal route, with no test button, no direct switch and no authorizations", async () => {
    personalLoad({ rules: [RULE] });
    mocks.connectEmailIntakePersonalMailbox.mockResolvedValue(MAILBOX);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" personal />);
    await screen.findByLabelText("IMAP server");
    expect(screen.queryByRole("button", { name: "Test connection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Personal mailboxes")).not.toBeInTheDocument();
    await fillForm(user);
    await user.click(screen.getByRole("button", { name: "Connect mailbox" }));
    await waitFor(() => expect(mocks.connectEmailIntakePersonalMailbox).toHaveBeenCalledWith("org-1", expect.objectContaining({ host: "imap.firm.mx", password: "app pass 1234" })));
    expect(mocks.connectEmailIntakeMailbox).not.toHaveBeenCalled();
    expect(mocks.listOrgMembers).not.toHaveBeenCalled();
  });

  it("adds a rule to the personal mailbox, not the firm's", async () => {
    personalLoad();
    mocks.addEmailIntakePersonalRule.mockResolvedValue(RULE);
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" personal />);
    await user.type(await screen.findByLabelText("Domain or address"), "client.com");
    await user.selectOptions(screen.getByLabelText("Matter"), "m-1");
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    await waitFor(() => expect(mocks.addEmailIntakePersonalRule).toHaveBeenCalledWith("org-1", { kind: "domain", pattern: "client.com", project_id: "p-1", matter_id: "m-1" }));
    expect(mocks.addEmailIntakeRule).not.toHaveBeenCalled();
  });
});

describe("the catalogs", () => {
  it("say the owner's decisions in es-MX as in en-US", async () => {
    const es = (await import("../../../../../packages/i18n/messages/es-MX.json")).default.emailIntake as Record<string, unknown>;
    const en = (await import("../../../../../packages/i18n/messages/en-US.json")).default.emailIntake as Record<string, unknown>;
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(es.personal as object).sort()).toEqual(Object.keys(en.personal as object).sort());
    expect(String(es.help)).toContain("sin la aceptación de un abogado");
    expect(String(es.direct)).toBe("Enviar directo a Donna");
    expect(String(es.help)).not.toMatch(/Antes de eso, no lo lee/);
  });
});

describe("the guide of the mailbox", () => {
  it("opens «Donna: requests mailbox» from «What is this?» next to the title", async () => {
    const user = userEvent.setup();
    render(<EmailIntakeSettings orgId="org-1" />);
    await screen.findByLabelText("IMAP server");
    await user.click(screen.getByRole("button", { name: "What is this?" }));
    expect(await screen.findByRole("dialog", { name: "Donna: requests mailbox" })).toBeInTheDocument();
  });
});
