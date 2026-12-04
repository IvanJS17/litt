import { afterEach, describe, expect, it, vi } from "vitest";
import { backendOrigin } from "./backendOrigin";

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("backendOrigin", () => {
    it("uses the configured URL without a trailing slash", () => {
        vi.stubEnv("API_BASE_URL", " https://api.example.test/base/ ");
        expect(backendOrigin()).toBe("https://api.example.test/base");
    });

    it("falls back to the local API outside production", () => {
        vi.stubEnv("API_BASE_URL", "");
        vi.stubEnv("NODE_ENV", "test");
        expect(backendOrigin()).toBe("http://localhost:3001");
    });

    it("requires API_BASE_URL in production", () => {
        vi.stubEnv("API_BASE_URL", "");
        vi.stubEnv("NODE_ENV", "production");
        expect(() => backendOrigin()).toThrow("API_BASE_URL is required at runtime.");
    });

    it("rejects a protocol other than http or https", () => {
        vi.stubEnv("API_BASE_URL", "ftp://api.example.test");
        expect(() => backendOrigin()).toThrow("API_BASE_URL must use http or https.");
    });
});
