import { describe, expect, it, vi } from "vitest";
import type { AppTranslate } from "@/i18n/Translate";
import { documentContextMenuItems } from "./DocumentTabActions";

const t = ((key: string) => key) as unknown as AppTranslate;

describe("documentContextMenuItems, a pasante's held draft", () => {
    it("lists download, convert and compare disabled with the reason instead of dropping them", () => {
        const items = documentContextMenuItems(t, { held: { convert: true, compare: true }, onOpen: vi.fn() });
        const held = items.filter((item) => item.disabledReason);
        expect(held.map((item) => item.label)).toEqual([
            "shared.documentTabActions.download",
            "shared.rowActions.convertHeld",
            "documents.compare.action",
        ]);
        for (const item of held) {
            expect(item.disabled).toBe(true);
            expect(item.disabledReason).toBe("shared.rowActions.needsMentorApproval");
        }
    });

    it("lists nothing held for a draft that may leave", () => {
        const items = documentContextMenuItems(t, { onDownload: vi.fn() });
        expect(items.some((item) => item.disabledReason)).toBe(false);
    });
});
