import { describe, expect, it } from "vitest";
import { McpToolError } from "../mcp.tools";
import { startRefusal } from "../mcp.tools.chat";
import { refuse } from "../mcp.tools.tabular";
import { FIRM_KEY_LIMIT_CODE, FIRM_KEY_LIMIT_DETAIL } from "../../../lib/firmKeyJobs";

// A connected application's tools answer the member's monthly limit on the
// firm's key with their usual refusal, carrying the same code and the same
// sentence the web shows. Conversations, workflows and quick actions refuse
// through the chat turn's start; a tabular run through its own.
function refusal(call: () => never): McpToolError {
    try {
        call();
    } catch (error) {
        return error as McpToolError;
    }
    throw new Error("expected a refusal");
}

describe("connected applications and the member's monthly limit on the firm's key", () => {
    it("a conversation turn is refused with the code and the sentence", () => {
        const refused = refusal(() => startRefusal({ ok: false, status: 409, code: FIRM_KEY_LIMIT_CODE, detail: FIRM_KEY_LIMIT_DETAIL }));
        expect(refused).toBeInstanceOf(McpToolError);
        expect(refused.code).toBe("firm_key_monthly_limit");
        expect(refused.message).toBe(FIRM_KEY_LIMIT_DETAIL);
    });

    it("a tabular run is refused with the code and the sentence", () => {
        const refused = refusal(() =>
            refuse({ ok: false, kind: "status", status: 409, body: { code: FIRM_KEY_LIMIT_CODE, detail: FIRM_KEY_LIMIT_DETAIL } }),
        );
        expect(refused.code).toBe("firm_key_monthly_limit");
        expect(refused.message).toBe(FIRM_KEY_LIMIT_DETAIL);
    });
});
