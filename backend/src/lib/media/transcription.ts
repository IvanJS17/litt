/**
 * Voice-note transcription with the FIRM's own key (docs/media.md). A client's recording is sent only to a provider
 * the firm itself brought a key for, in the owner's order: OpenAI, Mistral, Groq. A deployment's (platform) key and a
 * member's personal key are never used for a client's media: callers pass the firm's own keys (`getFirmOwnApiKeys`).
 * With none of the three, the note is kept as «nota de voz sin transcribir».
 */

import { createTranscriptionModel, TRANSCRIPTION_MODELS, type TranscriptionProvider } from "../llm/providers";
import type { UserApiKeys } from "../llm/types";
import { assertBoundedText } from "../modelJsonFence";

/** The owner's ranking: quality, then privacy, then cost. */
export const TRANSCRIPTION_ORDER: readonly TranscriptionProvider[] = ["openai", "mistral", "groq"];
/** The most characters one transcript keeps (an hour of speech is about 60,000). */
export const MAX_TRANSCRIPT_CHARS = 200_000;
export const TRANSCRIPTION_TIMEOUT_MS = 120_000;

export type TranscriptionChoice = { provider: TranscriptionProvider; model: string; apiKey: string };

/** The first provider of the order the firm has a key for, or null. */
export function pickTranscriptionKey(firmKeys: Pick<UserApiKeys, "openai" | "mistral" | "groq" | "disabledProviders">): TranscriptionChoice | null {
  for (const provider of TRANSCRIPTION_ORDER) {
    const apiKey = firmKeys[provider]?.trim();
    if (apiKey && !firmKeys.disabledProviders?.includes(provider)) return { provider, model: TRANSCRIPTION_MODELS[provider], apiKey };
  }
  return null;
}

export type TranscribeDeps = { fetch?: typeof fetch; abortSignal?: AbortSignal };

/** What the provider heard. The text is bounded before anything reads it (AGENTS rule 4). */
export async function transcribeAudio(choice: TranscriptionChoice, audio: Uint8Array, deps: TranscribeDeps = {}): Promise<string> {
  const { experimental_transcribe: transcribe } = await import("ai");
  const model = await createTranscriptionModel(choice.provider, choice.apiKey, { fetch: deps.fetch });
  const result = await transcribe({
    model,
    audio,
    abortSignal: deps.abortSignal ?? AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
    maxRetries: 1,
  });
  return assertBoundedText(result.text, MAX_TRANSCRIPT_CHARS).replaceAll("\0", "").trim();
}
