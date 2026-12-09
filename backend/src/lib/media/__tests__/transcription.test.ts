// A voice note is transcribed only with a key the FIRM saved, in the owner's order (OpenAI, Mistral, Groq), through
// the AI SDK's transcription models; the transport here is a fake, no provider is ever reached.
import { describe, expect, it } from "vitest";
import { pickTranscriptionKey, transcribeAudio, TRANSCRIPTION_ORDER, MAX_TRANSCRIPT_CHARS } from "../transcription";

const calls: { url: string; auth: string | null; model: string | null }[] = [];
const fakeFetch = (reply: unknown = { model: "fake", text: "Buenos días, necesito revisar el contrato de arrendamiento." }): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const form = init?.body instanceof FormData ? init.body : null;
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), model: form ? String(form.get("model")) : null });
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

describe("which key transcribes", () => {
  it("follows the owner's order and skips providers the firm has no key for", () => {
    expect(TRANSCRIPTION_ORDER).toEqual(["openai", "mistral", "groq"]);
    expect(pickTranscriptionKey({ openai: "sk-o", mistral: "m", groq: "g" })?.provider).toBe("openai");
    expect(pickTranscriptionKey({ mistral: "m", groq: "g" })?.provider).toBe("mistral");
    expect(pickTranscriptionKey({ groq: "g" })?.provider).toBe("groq");
    expect(pickTranscriptionKey({ openai: "  ", mistral: null })).toBeNull();
    expect(pickTranscriptionKey({})).toBeNull();
  });
  it("skips a provider the firm turned off", () => {
    expect(pickTranscriptionKey({ openai: "sk-o", mistral: "m", disabledProviders: ["openai"] })?.provider).toBe("mistral");
  });
});

describe("transcribeAudio", () => {
  const audio = new Uint8Array(Buffer.from("OggS\0\x02 synthetic"));
  it.each([
    ["openai", "https://api.openai.com/v1/audio/transcriptions", "gpt-4o-transcribe"],
    ["mistral", "https://api.mistral.ai/v1/audio/transcriptions", "voxtral-mini-transcribe-3-0"],
    ["groq", "https://api.groq.com/openai/v1/audio/transcriptions", "whisper-large-v3"],
  ] as const)("%s sends the audio to its own endpoint with the firm's key", async (provider, url, model) => {
    calls.length = 0;
    const text = await transcribeAudio({ provider, model, apiKey: `key-${provider}` }, audio, { fetch: fakeFetch() });
    expect(text).toBe("Buenos días, necesito revisar el contrato de arrendamiento.");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ url, auth: `Bearer key-${provider}`, model });
  });

  it("refuses a transcript longer than the bound before keeping it", async () => {
    await expect(
      transcribeAudio({ provider: "groq", model: "whisper-large-v3", apiKey: "g" }, audio, { fetch: fakeFetch({ model: "fake", text: "a".repeat(MAX_TRANSCRIPT_CHARS + 1) }) }),
    ).rejects.toMatchObject({ code: "text_too_long" });
  });
});
