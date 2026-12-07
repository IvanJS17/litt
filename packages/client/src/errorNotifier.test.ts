import { afterEach, describe, expect, it } from "vitest";
import { createErrorNotifier } from "./errorNotifier";
import { clearToasts, getSnapshot } from "./toastStore";

const present = () => ({});

describe("createErrorNotifier silence", () => {
    afterEach(() => clearToasts());

    it("shows an AbortError by default: a name is not a reason to stay silent", () => {
        const notify = createErrorNotifier({ present });
        const described = notify(new DOMException("aborted", "AbortError"), { action: "Save" });
        expect(described).not.toBeNull();
        expect(getSnapshot()).toHaveLength(1);
    });

    it("is silent only for what the client names", () => {
        const declined = Object.assign(new Error("declined"), { name: "AbortError", declined: true });
        const notify = createErrorNotifier({
            present,
            isSilent: (error) => (error as { declined?: boolean }).declined === true,
        });
        expect(notify(declined)).toBeNull();
        expect(getSnapshot()).toHaveLength(0);
        expect(notify(new DOMException("aborted", "AbortError"), { action: "Save" })).not.toBeNull();
        expect(getSnapshot()).toHaveLength(1);
    });
});
