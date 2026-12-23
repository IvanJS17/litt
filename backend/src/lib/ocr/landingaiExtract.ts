// LandingAI Extract, as an async job (REST v2):
//   POST /v2/extract/jobs           multipart: markdown, schema, model, service_tier
//   GET  /v2/extract/jobs/{job_id}  status, then result.extraction_metadata / result.metadata
// https://docs.landing.ai/dpt3/extract-async
//
// Same key, host and failure codes as the scan reading (lib/ocr/landingai.ts). Each value
// of the answer comes with `ranges`: [start, end) slices, in Unicode code points, of the
// Markdown that was sent. Nothing is retried: a job LandingAI accepted is billed.
import {
    isRecord,
    LANDINGAI_HOST,
    LANDINGAI_SERVICE_TIER,
    landingAiRequest,
    OcrError,
    type OcrDeps,
} from "./landingai";

/** Pinned snapshot, the one measured on a real deed (2026-12-22). */
export const LANDINGAI_EXTRACT_MODEL = "extract-20260903";
/** Send plus polling. Under the 600 s after which a running job is taken for abandoned. */
export const LANDINGAI_EXTRACT_TIMEOUT_MS = 3 * 60_000;
/** The answer echoes the Markdown it was sent (at most 600,000 characters here) beside the values. */
export const LANDINGAI_EXTRACT_RESPONSE_MAX_BYTES = 8 * 1024 * 1024;
const POLL_INTERVAL_MS = 3_000;

export type ExtractResult = {
    /** `extraction_metadata`: the schema's shape, each leaf `{value, ranges}`. */
    fields: Record<string, unknown>;
    credits: number;
    model: string;
};

export async function extractWithLandingAi(
    apiKey: string,
    input: { markdown: string; schema: unknown },
    deps: Pick<OcrDeps, "fetch" | "sleep" | "pollIntervalMs" | "totalTimeoutMs"> = {},
): Promise<ExtractResult> {
    const doFetch = deps.fetch ?? fetch;
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    if (!apiKey.trim()) throw new OcrError("ocr_key_invalid");
    const signal = AbortSignal.timeout(deps.totalTimeoutMs ?? LANDINGAI_EXTRACT_TIMEOUT_MS);
    const headers = { authorization: `Bearer ${apiKey}`, accept: "application/json" };

    const form = new FormData();
    // A file part, not a text field: a text field goes out with CRLF line breaks, and the ranges of the answer
    // are counted on what LandingAI receives, not on the Markdown they are looked up in.
    form.set("markdown", new Blob([input.markdown], { type: "text/markdown" }), "document.md");
    form.set("schema", JSON.stringify(input.schema));
    form.set("model", LANDINGAI_EXTRACT_MODEL);
    form.set("service_tier", LANDINGAI_SERVICE_TIER);
    const created = await landingAiRequest(
        doFetch,
        `${LANDINGAI_HOST}/v2/extract/jobs`,
        { method: "POST", headers, body: form },
        signal,
        undefined,
        LANDINGAI_EXTRACT_RESPONSE_MAX_BYTES,
    );
    // From here on the job was accepted (2xx): whatever goes wrong, a re-send would pay again.
    try {
        const jobId = created.body.job_id;
        // The id goes into a path: only the documented shape is accepted.
        if (typeof jobId !== "string" || !/^extract-[0-9a-z]{26}$/i.test(jobId)) throw new OcrError("ocr_unavailable");

        for (;;) {
            if (signal.aborted) throw new OcrError("ocr_unavailable");
            const { body } = await landingAiRequest(
                doFetch,
                `${LANDINGAI_HOST}/v2/extract/jobs/${jobId}`,
                { method: "GET", headers },
                signal,
                undefined,
                LANDINGAI_EXTRACT_RESPONSE_MAX_BYTES,
            );
            if (body.status === "completed") return readExtractResult(body);
            if (body.status !== "pending" && body.status !== "processing") throw new OcrError("ocr_unavailable");
            await sleep(deps.pollIntervalMs ?? POLL_INTERVAL_MS);
        }
    } catch (error) {
        const failure = error instanceof OcrError ? error : new OcrError("ocr_unavailable");
        failure.submitted = true;
        throw failure;
    }
}

function readExtractResult(body: Record<string, unknown>): ExtractResult {
    const result = body.result;
    if (!isRecord(result) || !isRecord(result.extraction_metadata)) throw new OcrError("ocr_unavailable");
    const metadata = isRecord(result.metadata) ? result.metadata : {};
    const billing = isRecord(metadata.billing) ? metadata.billing : {};
    const credits = Number(billing.total_credits);
    return {
        fields: result.extraction_metadata,
        credits: Number.isFinite(credits) && credits >= 0 ? credits : 0,
        model: typeof metadata.model_version === "string" ? metadata.model_version.slice(0, 80) : LANDINGAI_EXTRACT_MODEL,
    };
}
