import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { beginAssistantTurn } from "@/app/lib/assistantTurns";
import { useTrainingStanceHold } from "./useTrainingStanceHold";

vi.mock("@/app/lib/mikeApi", () => ({ getChat: vi.fn(), streamChatTurn: vi.fn(), stopChatTurn: vi.fn() }));

const begin = (chatId: string) =>
    beginAssistantTurn(chatId, {
        userMessage: { role: "user", content: "hola" },
        assistant: { role: "assistant", content: "", citations: [], events: [] },
        cancel: vi.fn(),
    });

describe("useTrainingStanceHold", () => {
    it("is null with no turn, and for no chat", () => {
        expect(renderHook(() => useTrainingStanceHold("chat-none")).result.current).toBeNull();
        expect(renderHook(() => useTrainingStanceHold(null)).result.current).toBeNull();
    });

    it("follows the hold of the turn streaming into the chat, and goes back to null when it ends", () => {
        const { result } = renderHook(() => useTrainingStanceHold("chat-h1"));
        const turn = begin("chat-h1");
        expect(result.current).toBeNull();
        act(() => turn.setTrainingHold({ state: "preparing", messageId: "m1" }));
        expect(result.current).toEqual({ state: "preparing", messageId: "m1" });
        act(() => turn.setTrainingHold({ state: "ready", messageId: "m1" }));
        expect(result.current).toEqual({ state: "ready", messageId: "m1" });
        act(() => turn.finish());
        expect(result.current).toBeNull();
    });

    it("finds the hold of a turn that began before the composer mounted", () => {
        const turn = begin("chat-h2");
        act(() => turn.setTrainingHold({ state: "ready", messageId: "m2" }));
        const { result } = renderHook(() => useTrainingStanceHold("chat-h2"));
        expect(result.current).toEqual({ state: "ready", messageId: "m2" });
        act(() => turn.finish());
    });

    it("does not show the hold of another chat", () => {
        const turn = begin("chat-h3");
        act(() => turn.setTrainingHold({ state: "preparing", messageId: "m3" }));
        const { result } = renderHook(() => useTrainingStanceHold("chat-h4"));
        expect(result.current).toBeNull();
        act(() => turn.finish());
    });
});
