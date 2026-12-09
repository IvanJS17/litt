"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getDocumentFile, getDocumentMedia, type DocumentMedia } from "@/app/lib/mikeApi";
import { firmSettingsHref } from "@/app/lib/settingsMap";
import { cn } from "@/app/lib/utils";
import { viewRoundingClass, type ViewRounding } from "./viewRounding";

/** How often a picture or a voice note that is still being read is asked about again, and how many times. */
const POLL_MS = 4_000;
const POLL_TIMES = 75;

type Reason = NonNullable<DocumentMedia["reason"]>;

// Written out, one key each: the catalog's keys are typed, and a reason that cannot happen for a kind says the generic failure.
const IMAGE_REASON_KEYS = {
    no_firm: "documents.media.reason.imageNoFirm",
    no_donna_model: "documents.media.reason.imageNoDonnaModel",
    no_firm_key: "documents.media.reason.imageNoFirmKey",
    no_vision: "documents.media.reason.imageNoVision",
    no_transcription_key: "documents.media.reason.imageProviderError",
    too_large: "documents.media.reason.imageTooLarge",
    daily_cap: "documents.media.reason.imageDailyCap",
    held: "documents.media.reason.imageHeld",
    provider_error: "documents.media.reason.imageProviderError",
} as const satisfies Record<Reason, string>;

const AUDIO_REASON_KEYS = {
    no_firm: "documents.media.reason.audioNoFirm",
    no_donna_model: "documents.media.reason.audioProviderError",
    no_firm_key: "documents.media.reason.audioProviderError",
    no_vision: "documents.media.reason.audioProviderError",
    no_transcription_key: "documents.media.reason.audioNoKey",
    too_large: "documents.media.reason.audioTooLarge",
    daily_cap: "documents.media.reason.audioDailyCap",
    held: "documents.media.reason.audioHeld",
    provider_error: "documents.media.reason.audioProviderError",
} as const satisfies Record<Reason, string>;

/** The reading or transcript without the label line the server puts on it (the card has its own title). */
export function mediaBody(text: string | null): string {
    if (!text) return "";
    const lines = text.split("\n");
    if (lines[0] && (lines[0] === "Transcripción automática" || lines[0] === "Lectura automática de la imagen")) return lines.slice(1).join("\n").trim();
    return text;
}

interface Props {
    documentId: string;
    versionId?: string | null;
    filename: string;
    kind: "image" | "audio";
    rounded?: ViewRounding;
    refetchKey?: number | string;
}

/**
 * A picture or a voice note of a matter, with what the firm's key read or heard of it (docs/media.md): the file
 * itself (the picture, or an audio player), then the reading or the transcript labelled as automatic, or the plain
 * line that says why there is none.
 */
export function MediaView({ documentId, versionId = null, filename, kind, rounded = true, refetchKey }: Props) {
    const t = useTranslations();
    const [url, setUrl] = useState<string | null>(null);
    const [fileFailed, setFileFailed] = useState(false);
    const mediaKey = `${documentId}:${versionId ?? ""}:${refetchKey ?? ""}`;
    const [loadedMedia, setLoadedMedia] = useState<{ key: string; media: DocumentMedia } | null>(null);
    // What belongs to another document or version is not shown while the new one loads.
    const media = loadedMedia?.key === mediaKey ? loadedMedia.media : null;
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let cancelled = false;
        let objectUrl: string | null = null;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- a new document or version starts from its own loading state
        setUrl(null);
        setFileFailed(false);
        void getDocumentFile(documentId, versionId).then(
            ({ blob }) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                setUrl(objectUrl);
            },
            () => {
                if (!cancelled) setFileFailed(true);
            },
        );
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [documentId, versionId, refetchKey, attempt]);

    useEffect(() => {
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let polls = 0;
        const load = async () => {
            try {
                const next = await getDocumentMedia(documentId, versionId);
                if (cancelled) return;
                setLoadedMedia({ key: mediaKey, media: next });
                if (next.status === "processing" && polls < POLL_TIMES) {
                    polls += 1;
                    timer = setTimeout(() => void load(), POLL_MS);
                }
            } catch {
                // The file is shown all the same; the reading stays out until the next visit.
            }
        };
        void load();
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [documentId, versionId, refetchKey, mediaKey]);

    const retry = useCallback(() => setAttempt((current) => current + 1), []);
    const reasonLine = media?.reason ? t((kind === "image" ? IMAGE_REASON_KEYS : AUDIO_REASON_KEYS)[media.reason]) : null;
    const body = mediaBody(media?.text ?? null);

    return (
        <div className={cn("flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-app-surface p-4", viewRoundingClass(rounded))}>
            {fileFailed ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
                    <span>{t("documents.media.loadFailed")}</span>
                    <button type="button" onClick={retry} className="font-medium underline focus-visible:outline-2 focus-visible:outline-offset-2">
                        {t("documents.media.retry")}
                    </button>
                </div>
            ) : !url ? (
                <div role="status" aria-label={t(kind === "image" ? "documents.media.loadingImage" : "documents.media.loadingAudio")} className="h-48 w-full animate-pulse rounded-lg bg-gray-100" />
            ) : kind === "image" ? (
                <a href={url} target="_blank" rel="noreferrer" aria-label={t("documents.media.openOriginal", { name: filename })} className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2">
                    {/* eslint-disable-next-line @next/next/no-img-element -- an object URL of the file the viewer fetched with its session */}
                    <img src={url} alt={filename} className="max-h-[60vh] w-full rounded-lg bg-gray-50 object-contain" />
                </a>
            ) : (
                <audio controls preload="metadata" src={url} aria-label={t("documents.media.audioLabel", { name: filename })} className="w-full" />
            )}

            <section className="space-y-2" aria-live="polite">
                {!media || media.status === "processing" ? (
                    <p className="text-sm text-gray-500">{t(kind === "image" ? "documents.media.loadingImage" : "documents.media.loadingAudio")}</p>
                ) : media.status === "ready" && body ? (
                    <>
                        <h3 className="text-sm font-medium text-gray-900">{t(kind === "image" ? "documents.media.readingTitle" : "documents.media.transcriptTitle")}</h3>
                        <p className="whitespace-pre-wrap break-words text-sm text-gray-800">{body}</p>
                        <p className="text-xs text-gray-500">
                            {kind === "image" ? t("documents.media.readingNote") : t("documents.media.transcriptNote", { provider: providerName(media.provider) })}
                        </p>
                    </>
                ) : (
                    <>
                        <p className="text-sm text-gray-800">{media.outdated ? t(OUTDATED_KEYS[kind === "image" ? (media.reason === "no_firm_key" ? "imageKey" : "imageModel") : "audioKey"]) : (reasonLine ?? t(kind === "image" ? "documents.media.reason.imageProviderError" : "documents.media.reason.audioProviderError"))}</p>
                        {media.outdated ? null : media.reason === "no_vision" || media.reason === "no_donna_model" ? (
                            <Hint orgId={media.settings_org_id} section="models-search" plain={t("documents.media.hints.chooseVisionModel")} where={t("documents.media.hints.whereModel")} />
                        ) : media.reason === "no_transcription_key" ? (
                            <Hint orgId={media.settings_org_id} section="providers" plain={t("documents.media.hints.addTranscriptionKey")} where={t("documents.media.hints.whereVoiceNotes")} />
                        ) : null}
                    </>
                )}
            </section>
        </div>
    );
}

const OUTDATED_KEYS = {
    imageModel: "documents.media.outdated.imageModel",
    imageKey: "documents.media.outdated.imageKey",
    audioKey: "documents.media.outdated.audioKey",
} as const;

/** What an administrator can do about it: the path as plain text, and a link to it when this reader can administer. */
function Hint({ orgId, section, plain, where }: { orgId: string | undefined; section: "models-search" | "providers"; plain: string; where: string }) {
    return (
        <p className="text-xs text-gray-500">
            {plain}
            {orgId ? (
                <>
                    {" "}
                    <Link href={firmSettingsHref(orgId, section)} className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2">
                        {where}
                    </Link>
                </>
            ) : null}
        </p>
    );
}

const PROVIDER_NAMES: Record<string, string> = { openai: "OpenAI", mistral: "Mistral", groq: "Groq" };
const providerName = (provider: string | null) => (provider ? (PROVIDER_NAMES[provider] ?? provider) : "");
