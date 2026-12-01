import type { NextFunction, Response } from "express";
import { describe, expect, it, vi } from "vitest";

const asked = vi.hoisted(() => vi.fn());
vi.mock("../middleware/auth", () => ({ requireMfaIfEnrolled: asked }));
import { requireMfaIfBodyCarries } from "../middleware/mfaIfBodyCarries";

/** Whether the guard asks for the second factor for a request with this body. */
function asks(guard: ReturnType<typeof requireMfaIfBodyCarries>, body: unknown) {
    asked.mockClear();
    const next = vi.fn();
    void guard({ body } as unknown as Parameters<typeof guard>[0], {} as Response, next as NextFunction);
    return asked.mock.calls.length === 1 && next.mock.calls.length === 0;
}

describe("requireMfaIfBodyCarries", () => {
    it("by value (the default): asks when the field has a value, not when it is missing or null", () => {
        const guard = requireMfaIfBodyCarries("visibility");
        expect(asks(guard, { visibility: "organization" })).toBe(true);
        expect(asks(guard, { visibility: null })).toBe(false);
        expect(asks(guard, { name: "x" })).toBe(false);
        expect(asks(guard, undefined)).toBe(false);
        expect(asks(guard, "visibility")).toBe(false);
    });

    it("by presence: asks when the body carries the field, null included, and not otherwise", () => {
        const guard = requireMfaIfBodyCarries("project_id", { whenNull: true });
        expect(asks(guard, { project_id: "p1" })).toBe(true);
        expect(asks(guard, { project_id: null })).toBe(true);
        expect(asks(guard, { title: "x" })).toBe(false);
        expect(asks(guard, {})).toBe(false);
        expect(asks(guard, null)).toBe(false);
        expect(asks(guard, [])).toBe(false);
        expect(asks(guard, Object.create({ project_id: "inherited" }))).toBe(false);
    });
});
