import { describe, expect, it } from "vitest";
import { INDEXNOW_KEY, INDEXNOW_KEY_PATH } from "@/app/lib/searchIndexing";
import { GET } from "./route";

describe("the IndexNow key file", () => {
    it("answers 200 as plain text, whose entire body is the key, at the path the key names", async () => {
        const response = GET();
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
        const body = await response.text();
        expect(body).toBe(INDEXNOW_KEY);
        expect(INDEXNOW_KEY_PATH).toBe(`/${INDEXNOW_KEY}.txt`);
    });
});
