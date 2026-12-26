import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import FileNamesSettingsPage from "./page";

vi.mock("@/app/contexts/WorkspaceContext", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/app/contexts/WorkspaceContext")>()),
    useWorkspace: () => ({ activeOrganization: { id: "firm-1", name: "Despacho Alfa", role: "admin" }, orgApiKeys: null }),
}));
vi.mock("@/app/contexts/UserProfileContext", () => ({
    useUserProfile: () => ({ profile: { personalWorkspaceDisabled: false } }),
}));

describe("FileNamesSettingsPage inside a firm's workspace", () => {
    it("does not repeat the firm's convention: it sends an administrator to the firm's File names, by that name", () => {
        render(<FileNamesSettingsPage />);
        expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Firm settings → File names" })).toHaveAttribute(
            "href",
            "/organizations/firm-1/settings/file-names",
        );
    });
});
