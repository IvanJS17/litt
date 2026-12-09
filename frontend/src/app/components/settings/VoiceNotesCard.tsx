"use client";

import { useId } from "react";
import { GlassCardUI } from "@mike/ui";
import { useTranslations } from "next-intl";
import { ApiKeyField } from "@/app/components/settings/ApiKeyField";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { SettingsDescription, SettingsLabel, SettingsNotice, SettingsTag, SettingsTagRow } from "@/app/components/settings/SettingsText";

const LINK_CLASS =
  "font-medium underline transition-colors hover:text-gray-950 focus-visible:outline-2 focus-visible:outline-offset-2";
const GROQ_CONSOLE = "https://console.groq.com/";

/** The providers that can transcribe, in the order LiTT tries them (docs/media.md). */
export type TranscriptionProviderName = "openai" | "mistral" | "groq";

/**
 * The firm's voice-note transcription: which of its keys transcribes today (OpenAI, then Mistral, then Groq), or, when
 * none does, the three steps to add a Groq key and the field to paste it. Voice notes of WhatsApp groups and audio files
 * uploaded to a matter are transcribed with a key the firm saved, never with one of LiTT's own.
 */
export function VoiceNotesCard({
  provider,
  hasGroqKey,
  canManage = true,
  loading = false,
  onSaveKey,
  onRemoveKey,
}: {
  /** The provider whose firm key transcribes today, or null when none does. */
  provider: TranscriptionProviderName | null;
  /** The firm saved a Groq key. */
  hasGroqKey: boolean;
  canManage?: boolean;
  loading?: boolean;
  onSaveKey: (value: string) => Promise<boolean>;
  onRemoveKey: () => Promise<boolean>;
}) {
  const t = useTranslations();
  const headingId = useId();
  const disclaimerId = useId();
  const names = { openai: t("settings.voiceNotes.providerOpenai"), mistral: t("settings.voiceNotes.providerMistral"), groq: t("settings.voiceNotes.providerGroq") };
  // The guide and the field are for the case where Groq is the way (none transcribes yet, or Groq already does).
  const showGroq = !loading && canManage && (provider === null || provider === "groq");
  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <SettingsTagRow>
        <SettingsHeading id={headingId}>{t("settings.voiceNotes.title")}</SettingsHeading>
        <SettingsTag kind="optional" />
      </SettingsTagRow>
      <GlassCardUI>
        <SettingsRow>
          <div className="min-w-0 space-y-2">
            <SettingsDescription>{t("settings.voiceNotes.summary")}</SettingsDescription>
            {loading ? (
              <div className="h-4 w-2/3 animate-pulse rounded bg-app-surface" aria-hidden="true" />
            ) : (
              <SettingsLabel>
                {provider ? t("settings.voiceNotes.usingProvider", { provider: names[provider] }) : t("settings.voiceNotes.noKey")}
              </SettingsLabel>
            )}
          </div>
        </SettingsRow>
        {showGroq ? (
          <>
            <SettingsRow>
              <div className="min-w-0 space-y-2">
                {provider === null ? (
                  <>
                    <SettingsLabel>{t("settings.voiceNotes.guideTitle")}</SettingsLabel>
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-600">
                      <li>
                        {t("settings.voiceNotes.guideStep1")}{" "}
                        <a href={GROQ_CONSOLE} target="_blank" rel="noreferrer" className={LINK_CLASS}>
                          {t("settings.voiceNotes.siteLink")}
                        </a>
                      </li>
                      <li>{t("settings.voiceNotes.guideStep2")}</li>
                      <li>{t("settings.voiceNotes.guideStep3")}</li>
                    </ol>
                  </>
                ) : null}
                <SettingsNotice
                  bodyId={disclaimerId}
                  entries={[
                    { icon: "send", label: t("settings.signals.thirdParty") },
                    { icon: "receipt", label: t("settings.signals.cost") },
                  ]}
                >
                  {t("settings.voiceNotes.disclaimer")} {t("settings.voiceNotes.cost")}
                </SettingsNotice>
              </div>
            </SettingsRow>
            <ApiKeyField
              label={t("settings.voiceNotes.keyLabel")}
              description={t("settings.voiceNotes.saveToTurnOn")}
              hasSavedKey={hasGroqKey}
              onSave={onSaveKey}
              onRemove={onRemoveKey}
            />
          </>
        ) : null}
      </GlassCardUI>
    </section>
  );
}
