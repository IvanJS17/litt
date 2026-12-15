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
    });

    it.each([
        ["en-US", "approval", "Review. Choose how edits are applied"],
        ["en-US", "direct", "Edit. Choose how edits are applied"],
        ["es-MX", "approval", "Revisar. Elige cómo se aplican las ediciones"],
        ["es-MX", "direct", "Editar. Elige cómo se aplican las ediciones"],
    ] as const)(
        "is named by its mode, and its word and icon-only forms are one CSS rule (%s, %s)",
        async (locale, mode, name) => {
            await inPane(locale, <EditApplyModeMenu mode={mode} onModeChange={vi.fn()} />);
            const toggle = screen.getByRole("button", { name });
            expect(toggle).toHaveAttribute("title", name);
            // Under a 20rem composer only the icon shows; from there the word does.
            expect(toggle).toHaveClass("w-8", "px-0", "@min-[20rem]:w-auto");
            expect(toggle.querySelector("span")).toHaveClass("hidden", "@min-[20rem]:inline");
            expect(toggle.querySelector("svg")).not.toBeNull();
        },
    );
});
