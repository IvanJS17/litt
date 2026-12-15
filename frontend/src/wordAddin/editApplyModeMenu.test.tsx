import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Locale } from "@litt/i18n";
import { LocaleProvider } from "../../../word-addin/src/taskpane/i18n/LocaleProvider";
import { loadLocale } from "../../../word-addin/src/taskpane/i18n/loadLocale";
import { EditApplyModeMenu } from "../../../word-addin/src/taskpane/components/assistant/EditApplyModeMenu";

async function inPane(locale: Locale, ui: React.ReactElement) {
    const initial = await loadLocale(locale);
    return render(<LocaleProvider initial={initial}>{ui}</LocaleProvider>);
}

describe("the apply-mode toggle in the Word composer", () => {
    it("shows its word and is named by its mode", async () => {
        await inPane("en-US", <EditApplyModeMenu mode="approval" onModeChange={vi.fn()} />);
        const toggle = screen.getByTestId("edit-apply-toggle");
        expect(toggle).toHaveTextContent("Review");
        expect(toggle).toHaveAttribute("aria-label", "Review. Choose how edits are applied");
        expect(toggle).not.toHaveAttribute("data-icon-only");
    });

    it.each([
        ["en-US", "approval", "Review. Choose how edits are applied"],
        ["en-US", "direct", "Edit. Choose how edits are applied"],
        ["es-MX", "approval", "Revisar. Elige cómo se aplican las ediciones"],
        ["es-MX", "direct", "Editar. Elige cómo se aplican las ediciones"],
    ] as const)(
        "keeps the mode in its name when only the icon is drawn (%s, %s)",
        async (locale, mode, name) => {
            await inPane(locale, <EditApplyModeMenu mode={mode} onModeChange={vi.fn()} iconOnly />);
            const toggle = screen.getByRole("button", { name });
            expect(toggle).toHaveAttribute("title", name);
            expect(toggle).toHaveAttribute("data-icon-only", "true");
            expect(toggle).toHaveTextContent("");
            expect(toggle.querySelector("svg")).not.toBeNull();
            expect(toggle).toHaveClass("w-8", "px-0");
        },
    );
});
