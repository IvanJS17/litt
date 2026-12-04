import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ResetPasswordPage from "./page";

const {
    getAuthSession,
    updateAuthPassword,
    listMfaFactors,
    challengeAndVerifyMfa,
    searchParams,
} = vi.hoisted(() => ({
    getAuthSession: vi.fn(),
    updateAuthPassword: vi.fn(),
    listMfaFactors: vi.fn(),
    challengeAndVerifyMfa: vi.fn(),
    searchParams: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
    useSearchParams: () => searchParams,
    useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/app/lib/authApi", () => ({
    getAuthSession,
    updateAuthPassword,
    listMfaFactors,
    challengeAndVerifyMfa,
    getMfaAssurance: vi.fn(),
}));

vi.mock("@/app/components/site-logo", () => ({
    SiteLogo: () => <div>LiTT</div>,
}));

async function submitPassword(password: string) {
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), password);
    await user.type(screen.getByLabelText("Confirm new password"), password);
    await user.click(screen.getByRole("button", { name: "Update password" }));
    return user;
}

describe("ResetPasswordPage", () => {
    beforeEach(() => {
        getAuthSession.mockReset();
        updateAuthPassword.mockReset();
        getAuthSession.mockResolvedValue({ id: "user-1" });
        listMfaFactors.mockReset();
        challengeAndVerifyMfa.mockReset();
        listMfaFactors.mockResolvedValue({
            totp: [{ id: "factor-1", factor_type: "totp" }],
        });
        challengeAndVerifyMfa.mockResolvedValue(undefined);
    });

    function needsSecondLevel(code: string) {
        return Object.assign(new Error("Verify with your authenticator app"), {
            status: code === "insufficient_aal" ? 401 : 403,
            code,
        });
    }

    async function enterCode(user: ReturnType<typeof userEvent.setup>) {
        await user.click(await screen.findByLabelText("Verification code digit 1"));
        await user.paste("123456");
        await user.click(screen.getByRole("button", { name: "Verify" }));
    }

    it.each(["insufficient_aal", "mfa_verification_required"])(
        "asks for the verification code (%s) and then sets the same password",
        async (code) => {
            updateAuthPassword
                .mockRejectedValueOnce(needsSecondLevel(code))
                .mockResolvedValueOnce({ user: { id: "user-1" } });
            render(<ResetPasswordPage />);

            const user = await submitPassword("correct-horse-battery");

            expect(
                await screen.findByText(/Enter a code from your authenticator app to set your new password/),
            ).toBeInTheDocument();
            expect(screen.queryByText("Password updated")).not.toBeInTheDocument();
            expect(updateAuthPassword).toHaveBeenCalledTimes(1);

            await enterCode(user);

            expect(await screen.findByText("Password updated")).toBeInTheDocument();
            expect(challengeAndVerifyMfa).toHaveBeenCalledWith("factor-1", "123456");
            expect(updateAuthPassword).toHaveBeenCalledTimes(2);
            expect(updateAuthPassword).toHaveBeenLastCalledWith("correct-horse-battery", true);
        },
    );

    it("keeps the form and says the code is needed when the prompt is dismissed", async () => {
        updateAuthPassword.mockRejectedValue(needsSecondLevel("insufficient_aal"));
        render(<ResetPasswordPage />);

        const user = await submitPassword("correct-horse-battery");
        await user.click(await screen.findByRole("button", { name: "Cancel" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Enter the code from your authenticator app to set your new password.",
        );
        expect(screen.getByLabelText("New password")).toHaveValue("correct-horse-battery");
        expect(updateAuthPassword).toHaveBeenCalledTimes(1);
        expect(challengeAndVerifyMfa).not.toHaveBeenCalled();
    });

    it("does not ask for a code when the account has no second factor", async () => {
        updateAuthPassword.mockResolvedValue({ user: { id: "user-1" } });
        render(<ResetPasswordPage />);

        await submitPassword("correct-horse-battery");

        expect(await screen.findByText("Password updated")).toBeInTheDocument();
        expect(listMfaFactors).not.toHaveBeenCalled();
        expect(updateAuthPassword).toHaveBeenCalledTimes(1);
    });

    it("says what is wrong with a password the server rejects", async () => {
        updateAuthPassword.mockRejectedValue(
            Object.assign(new Error("Password is too weak"), {
                status: 422,
                code: "weak_password",
            }),
        );
        render(<ResetPasswordPage />);

        await submitPassword("correct-horse-battery");

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Choose a stronger password: at least 10 characters, mixing letters, numbers, and symbols.",
        );
    });

    it("keeps the button live and says what is missing when a field is empty", async () => {
        render(<ResetPasswordPage />);
        const user = userEvent.setup();
        const update = await screen.findByRole("button", { name: "Update password" });
        expect(update).toBeEnabled();
        await user.click(update);
        expect(await screen.findByRole("alert")).toHaveTextContent("Enter the password in both fields.");
        expect(updateAuthPassword).not.toHaveBeenCalled();
    });

    it("refuses a password past bcrypt's limit before calling the API", async () => {
        render(<ResetPasswordPage />);

        await submitPassword("x".repeat(73));

        expect(updateAuthPassword).not.toHaveBeenCalled();
        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Password must be at most 72 UTF-8 bytes. Accented characters and emoji can use more than one byte.",
        );
    });

    it("blames the connection, not the link, when the request never lands", async () => {
        getAuthSession.mockRejectedValue(new TypeError("Failed to fetch"));
        render(<ResetPasswordPage />);

        expect(
            await screen.findByText(
                "LiTT couldn't reach the server. Check your connection and try again.",
            ),
        ).toBeInTheDocument();
    });

    it("still calls a spent link spent", async () => {
        getAuthSession.mockRejectedValue(
            Object.assign(new Error("Session not found"), { status: 401 }),
        );
        render(<ResetPasswordPage />);

        expect(
            await screen.findByText(
                "This password-reset link is invalid or has expired.",
            ),
        ).toBeInTheDocument();
    });
});
