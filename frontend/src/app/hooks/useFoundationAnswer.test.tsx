import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import enUS from "../../../../packages/i18n/messages/en-US.json";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { putFoundationAnswer } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { useFoundationAnswer } from "./useFoundationAnswer";

const auth = vi.hoisted(() => ({ user: { id: "pupil-1" } as { id: string } | null }));
vi.mock("@/app/contexts/AuthContext", () => ({
    useOptionalAuth: () => ({ user: auth.user }),
}));
vi.mock("@/app/lib/mikeApi", () => ({ putFoundationAnswer: vi.fn(async () => ({})) }));
vi.mock("@/app/lib/userFacingError", () => ({ notifyError: vi.fn() }));

const wrapper = ({ children }: { children: ReactNode }) => (
    <IntlClientProvider locale="en-US" messages={enUS}>
        {children}
    </IntlClientProvider>
);

// The answer to the basis question is the note author's to write: a mentor
// reading the pupil's chat is not offered it, and a failed save is said once
// and given back to the field.
describe("useFoundationAnswer", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        auth.user = { id: "pupil-1" };
    });

    it("saves the answer for the note, and says nothing when it works", async () => {
        const { result } = renderHook(() => useFoundationAnswer({ trainee_user_id: "pupil-1" }), { wrapper });
        await act(() => result.current!("note-1", "Por el artículo 47."));
        expect(putFoundationAnswer).toHaveBeenCalledWith("note-1", "Por el artículo 47.");
        expect(notifyError).not.toHaveBeenCalled();
    });

    it("says why saving failed, once, and rejects so the field keeps what was written", async () => {
        const failure = new Error("offline");
        vi.mocked(putFoundationAnswer).mockRejectedValueOnce(failure);
        const { result } = renderHook(() => useFoundationAnswer({ trainee_user_id: "pupil-1" }), { wrapper });
        await expect(act(() => result.current!("note-1", "Por el artículo 47."))).rejects.toBe(failure);
        expect(notifyError).toHaveBeenCalledTimes(1);
        expect(notifyError).toHaveBeenCalledWith(failure, expect.objectContaining({ action: "save your answer" }));
    });

    it("offers nothing to somebody who is not the note's author", () => {
        auth.user = { id: "mentor-1" };
        const { result } = renderHook(() => useFoundationAnswer({ trainee_user_id: "pupil-1" }), { wrapper });
        expect(result.current).toBeUndefined();
    });

    it("offers it where the note does not say whose it is, or nobody is known yet", () => {
        const unknownAuthor = renderHook(() => useFoundationAnswer({}), { wrapper });
        expect(unknownAuthor.result.current).toBeTypeOf("function");
        auth.user = null;
        const noUser = renderHook(() => useFoundationAnswer({ trainee_user_id: "pupil-1" }), { wrapper });
        expect(noUser.result.current).toBeTypeOf("function");
        const noNote = renderHook(() => useFoundationAnswer(undefined), { wrapper });
        expect(noNote.result.current).toBeTypeOf("function");
    });
});
