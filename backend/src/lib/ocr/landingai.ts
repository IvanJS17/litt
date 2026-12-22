// LandingAI Agentic Document Extraction, Parse Jobs (REST v2):
//   POST /v2/parse/jobs            multipart: document, model, service_tier, options
//   GET  /v2/parse/jobs/{job_id}   status, then result.markdown / result.metadata
// https://docs.landing.ai/dpt3/parse-async
//
// The key is the owner's own (never the platform's) and travels only in the
// Authorization header to the one fixed host below. Redirects are refused so
// the header cannot follow one to another origin. Neither the key, the
// document nor LandingAI's response text appears in a message or a log: every
// failure is a static code the interface already knows (OcrError.code).
import { AppError } from "../appError";
import { readOcrPages, readOcrWords, type OcrPage, type OcrPageWords } from "./pages";

/** US region. An EU key (ade.eu-west-1.landing.ai) does not work here. */
export const LANDINGAI_HOST = "https://api.ade.landing.ai";
/**
 * Pinned snapshot: the only DPT-3 Pro one that grounds text word by word
 * (`atomic_grounding`), which is what the viewer's selectable text layer needs.
 * `-latest` runs a line-level snapshot.
 */
export const LANDINGAI_MODEL = "dpt-3-pro-20261111";
/** Half the credits of the priority tier; nobody is waiting on the reply. */
export const LANDINGAI_SERVICE_TIER = "standard";
/**
 * What an async Parse Job takes: 1 GiB per PDF (https://docs.landing.ai/dpt3/rate-limits),
 * far over the 100 MiB an upload accepts, so any stored PDF is readable. The 50 MiB
 * limit in those docs is the synchronous endpoint's; this client only uses jobs.
 */
export const LANDINGAI_ASYNC_MAX_BYTES = 1024 * 1024 * 1024;
/** Base of a reading's total time (send + polling); `totalTimeoutFor` adds the send allowance. */
export const LANDINGAI_TOTAL_TIMEOUT_MS = 10 * 60_000;
const MIB = 1024 * 1024;
/** Time to put a file on the wire: 1 s per MiB (a 1 MiB/s link), on top of a minute for the request itself. */
const sendAllowanceMs = (bytes: number) => Math.ceil(bytes / MIB) * 1000;
/** The total grows with the file so a long send never eats the polling time: 600 s + 1 s per MiB. */
export const totalTimeoutFor = (bytes: number) => LANDINGAI_TOTAL_TIMEOUT_MS + sendAllowanceMs(bytes);
const REQUEST_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 3_000;

export type OcrErrorCode =
    | "ocr_key_invalid"
    | "ocr_no_credits"
    | "ocr_unavailable"
    | "ocr_too_large"
    | "ocr_not_supported"
    // Split (layer 7, landingaiSplit.ts): more text, pages or types than Split takes.
    | "split_too_large";

/**
 * A reading that failed in a way the person can be told about. `retryable`
 * is true only for failures a later attempt can fix (LandingAI busy or down);
 * a refused key, an empty account or a file it will not read stay failed.
 */
export class OcrError extends AppError {
    readonly code: OcrErrorCode;
    readonly retryable: boolean;
    /**
     * LandingAI had already accepted the file (a job exists and is billed) when this
     * happened. A new attempt would send and bill the same pages again, so the caller
     * must not retry on its own: only the person's "Volver a intentar" does.
     */
    submitted = false;
    constructor(code: OcrErrorCode) {
        super("ocr.landingai_error", `Scan reading failed: ${code}`);
        this.code = code;
        this.retryable = code === "ocr_unavailable";
    }
}

export type OcrResult = {
    /** The text of each page, by real PDF page number. */
    pages: OcrPage[];
    /** The words of each page with their normalized boxes (empty when the response has none). */
    words: OcrPageWords[];
    pageCount: number;
    /** 1-indexed pages LandingAI could not read; the rest of the result is good. */
    failedPages: number[];
    credits: number;
    model: string;
};

export type OcrDeps = {
    fetch?: typeof fetch;
    signal?: AbortSignal;
    sleep?: (ms: number) => Promise<void>;
    totalTimeoutMs?: number;
    pollIntervalMs?: number;
    /**
     * 1-indexed pages to parse (`options.pages`, https://docs.landing.ai/dpt3/parse-input.md);
     * only these are billed. Omitted: the whole document.
     */
    pages?: readonly number[];
    /** Called with the job's own progress estimate (0 to 1) on each poll while it runs. */
    onProgress?: (progress: number) => void;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function statusError(status: number): OcrError {
    if (status === 401 || status === 403) return new OcrError("ocr_key_invalid");
    if (status === 402) return new OcrError("ocr_no_credits");
    if (status === 413) return new OcrError("ocr_too_large");
    if (status === 422) return new OcrError("ocr_not_supported");
    return new OcrError("ocr_unavailable");
}

function failedJobError(code: unknown): OcrError {
    if (typeof code === "string") {
        if (/^(encrypted_pdf_|password_|corrupt_pdf|ParseCorrupt|unsupported|validation_error)/.test(code))
            return new OcrError("ocr_not_supported");
        if (/(TooLarge|too_large|too_many_pages)/.test(code)) return new OcrError("ocr_too_large");
        if (code === "invalid_api_key") return new OcrError("ocr_key_invalid");
    }
    return new OcrError("ocr_unavailable");
}

/**
 * A multipart/form-data body that streams the PDF in 1 MiB views of the bytes the
 * caller already holds. `FormData` + `Blob` would copy a 100 MiB file twice or more
 * (measured: about 375 MiB of extra RSS for 90 MiB; streaming adds about 15 MiB).
 * Field values are fixed ASCII strings and the file name is ours.
 */
export function multipartBody(
    fields: Record<string, string>,
    file: { name: string; filename: string; type: string; bytes: ArrayBuffer | Uint8Array },
): { body: ReadableStream<Uint8Array>; headers: Record<string, string> } {
    const boundary = `----litt-${crypto.randomUUID()}`;
    const text = new TextEncoder();
    const head = text.encode(
        Object.entries(fields)
            .map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
            .join("") +
            `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\nContent-Type: ${file.type}\r\n\r\n`,
    );
    const tail = text.encode(`\r\n--${boundary}--\r\n`);
    const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes);
    const CHUNK = 1024 * 1024;
    let at = -1;
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            if (at === -1) {
                controller.enqueue(head);
                at = 0;
            } else if (at < bytes.byteLength) {
                controller.enqueue(bytes.subarray(at, at + CHUNK));
                at += CHUNK;
            } else {
                controller.enqueue(tail);
                controller.close();
            }
        },
    });
    return {
        body,
        headers: {
            "content-type": `multipart/form-data; boundary=${boundary}`,
            "content-length": String(head.byteLength + bytes.byteLength + tail.byteLength),
        },
    };
}

/** One call to the fixed LandingAI host: redirects refused, a static OcrError for every failure. Shared with Split. */
export async function landingAiRequest(
    doFetch: typeof fetch,
    url: string,
    init: RequestInit,
    signal: AbortSignal,
    timeoutMs: number = REQUEST_TIMEOUT_MS,
    /** A bound on the answer's size, read before it is parsed (Extract; docs/document-summary.md). */
    maxBytes?: number,
): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;
    try {
        response = await doFetch(url, {
            ...init,
            // The key rides in a header, and fetch forwards custom headers
            // across origins on a redirect. LandingAI needs none.
            redirect: "manual",
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        });
    } catch {
        // Timeout, abort or network failure: nothing about it is the person's to fix.
        throw new OcrError("ocr_unavailable");
    }
    if (response.status !== 200 && response.status !== 202 && response.status !== 206) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
    }
    try {
        const parsed = maxBytes === undefined ? await response.json() : JSON.parse(await boundedBody(response, maxBytes));
        return { status: response.status, body: parsed as Record<string, unknown> };
    } catch {
        // The service answered 2xx: it took the request. A body that cannot be read must never lead to a re-send.
        const unreadable = new OcrError("ocr_unavailable");
        unreadable.submitted = true;
        throw unreadable;
    }
}

/** The body as text, never more than `maxBytes`: past that the rest is not read and the call fails. */
async function boundedBody(response: Response, maxBytes: number): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) return "";
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error("response_too_large");
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value);

/** Read one scanned PDF with LandingAI and return its Markdown. */
export async function parsePdfWithLandingAi(
    apiKey: string,
    pdf: ArrayBuffer | Uint8Array,
    deps: OcrDeps = {},
): Promise<OcrResult> {
    const doFetch = deps.fetch ?? fetch;
    const sleep = deps.sleep ?? defaultSleep;
    const pollMs = deps.pollIntervalMs ?? POLL_INTERVAL_MS;
    if (!apiKey.trim()) throw new OcrError("ocr_key_invalid");
    if (pdf.byteLength === 0) throw new OcrError("ocr_not_supported");
    if (pdf.byteLength > LANDINGAI_ASYNC_MAX_BYTES) throw new OcrError("ocr_too_large");

    const total = AbortSignal.timeout(deps.totalTimeoutMs ?? totalTimeoutFor(pdf.byteLength));
    const signal = deps.signal ? AbortSignal.any([deps.signal, total]) : total;
    const headers = { authorization: `Bearer ${apiKey.trim()}`, accept: "application/json" };

    const multipart = multipartBody(
        {
            model: LANDINGAI_MODEL,
            service_tier: LANDINGAI_SERVICE_TIER,
            options: JSON.stringify({ atomic_grounding: true, ...(deps.pages ? { pages: deps.pages } : {}) }),
        },
        { name: "document", filename: "document.pdf", type: "application/pdf", bytes: pdf },
    );

    const created = await landingAiRequest(
        doFetch,
        `${LANDINGAI_HOST}/v2/parse/jobs`,
        { method: "POST", headers: { ...headers, ...multipart.headers }, body: multipart.body, duplex: "half" } as RequestInit,
        signal,
        // Sending the file takes part of the request's time: allow 1 MiB per second on top of the usual minute, never past the job's own total.
        REQUEST_TIMEOUT_MS + sendAllowanceMs(pdf.byteLength),
    );
    // From here on the file was accepted (2xx): whatever goes wrong, a re-send would pay again.
    try {
        const jobId = created.body.job_id;
        // The id goes into a path: only the documented shape is accepted.
        if (typeof jobId !== "string" || !/^parse-[0-9a-z]{26}$/i.test(jobId)) throw new OcrError("ocr_unavailable");
        return await pollJob(doFetch, sleep, pollMs, signal, headers, jobId, deps);
    } catch (error) {
        const failure = error instanceof OcrError ? error : new OcrError("ocr_unavailable");
        failure.submitted = true;
        throw failure;
    }
}

async function pollJob(
    doFetch: typeof fetch,
    sleep: (ms: number) => Promise<void>,
    pollMs: number,
    signal: AbortSignal,
    headers: Record<string, string>,
    jobId: string,
    deps: OcrDeps,
): Promise<OcrResult> {
    for (;;) {
        if (signal.aborted) throw new OcrError("ocr_unavailable");
        const polled = await landingAiRequest(
            doFetch,
            `${LANDINGAI_HOST}/v2/parse/jobs/${jobId}`,
            { method: "GET", headers },
            signal,
        );
        const status = polled.body.status;
        if (status === "failed") {
            throw failedJobError(isRecord(polled.body.error) ? polled.body.error.code : undefined);
        }
        if (status === "completed") return readResult(polled.body, deps.pages);
        const progress = Number(polled.body.progress);
        if (Number.isFinite(progress) && progress > 0 && progress < 1) deps.onProgress?.(progress);
        if (status !== "pending" && status !== "processing") throw new OcrError("ocr_unavailable");
        await sleep(pollMs);
    }
}

function readResult(body: Record<string, unknown>, only?: readonly number[]): OcrResult {
    const result = body.result;
    // A result delivered to a URL (output_url) is never requested, so a
    // completed job without an inline result is not one we can use.
    if (!isRecord(result) || typeof result.markdown !== "string") throw new OcrError("ocr_unavailable");
    const metadata = isRecord(result.metadata) ? result.metadata : isRecord(body.metadata) ? body.metadata : {};
    const billing = isRecord(metadata.billing) ? metadata.billing : {};
    const pageCount = Number(metadata.page_count);
    const credits = Number(billing.total_credits);
    const pages = readOcrPages(result.markdown, result.structure, Number.isInteger(pageCount) ? pageCount : 0, only);
    // Without a reliable page for every passage the reading is not usable: the
    // assistant must be able to cite "page N" as it does with a text PDF.
    if (!pages) throw new OcrError("ocr_unavailable");
    return {
        pages,
        words: readOcrWords(result.markdown, result.structure),
        pageCount: Number.isInteger(pageCount) && pageCount > 0 ? pageCount : 0,
        failedPages: Array.isArray(metadata.failed_pages)
            ? metadata.failed_pages.filter((page): page is number => Number.isInteger(page) && page > 0)
            : [],
        credits: Number.isFinite(credits) && credits >= 0 ? credits : 0,
        model: typeof metadata.model_version === "string" ? metadata.model_version : LANDINGAI_MODEL,
    };
}
