import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("/llms.txt", () => {
    it("answers 200 as plain text with the beta access link, support and the maker credit", async () => {
        const response = GET();
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
        const body = await response.text();
        expect(body).toContain("https://tally.so/r/2jAeGL?origen=llms");
        expect(body).toContain("Beta por invitación");
        expect(body).toContain("soporte@asteroitt.com");
        expect(body).toMatch(/Hecho por Asteroitt/);
        expect(body).toContain("https://asteroitt.com/productos/litt/");
    });
});
