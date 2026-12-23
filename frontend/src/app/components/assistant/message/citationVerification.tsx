import { CircleAlert, CircleDashed } from "lucide-react";
import type { Citation, DocumentCitationQuote } from "../../shared/types";
import { PillButtonUI } from "@mike/ui";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../ui/popover";
import { useTranslations } from "next-intl";
import type { AppTranslate } from "@/i18n/Translate";

/** `unchecked`: the source text was not available, so nothing is known about the quote. */
export type CitationVerificationDisplayState = "verified" | "unverified" | "unchecked";

const UNVERIFIED_PRESENTATION = {
  labelKey: "assistant.citationVerification.couldNotVerifyQuote",
  descriptionKey: "assistant.citationVerification.quoteCouldNotBeMatched",
  pillClassName:
    "!bg-red-100/85 !text-red-800 hover:!bg-red-200/80 hover:!text-red-800 dark:!bg-red-950 dark:!text-white dark:hover:!bg-red-900 dark:hover:!text-white",
  titleKey: "assistant.citationVerification.quoteNotFoundInDocument",
  detailKey: "assistant.citationVerification.theLanguageModelProducedAQuote",
  badgeClassName: "!text-red-600 hover:!text-red-700",
  Icon: CircleAlert,
} as const;

const UNCHECKED_PRESENTATION = {
  labelKey: "assistant.citationVerification.couldNotCheckQuote",
  descriptionKey: "assistant.citationVerification.couldNotCheckQuote",
  titleKey: "assistant.citationVerification.couldNotCheckQuote",
  detailKey: "assistant.citationVerification.sourceTextWasNotAvailable",
  pillClassName:
    "border border-dashed !border-gray-400 !bg-gray-100 !text-gray-600 dark:!bg-gray-800 dark:!text-gray-200",
  badgeClassName: "!text-gray-600 hover:!text-gray-800 dark:!text-gray-200",
  Icon: CircleDashed,
} as const;

const PRESENTATION = {
  unverified: UNVERIFIED_PRESENTATION,
  unchecked: UNCHECKED_PRESENTATION,
} as const;

export function citationVerificationState(
  citation: Citation,
): CitationVerificationDisplayState {
  if (citation.verified !== false) return "verified";
  const quotes = "quotes" in citation ? citation.quotes : undefined;
  const failed = (Array.isArray(quotes) ? quotes : [])
    .map(quoteVerificationState)
    .filter((state) => state !== "verified");
  return failed.length > 0 && failed.every((state) => state === "unchecked") ? "unchecked" : "unverified";
}

export function quoteVerificationState(
  quote: Pick<DocumentCitationQuote, "verification">,
): CitationVerificationDisplayState {
  if (quote.verification?.verified !== false) return "verified";
  return quote.verification.not_checked ? "unchecked" : "unverified";
}

export function citationVerificationPillClassName(citation: Citation): string {
  const state = citationVerificationState(citation);
  return state === "verified" ? "" : PRESENTATION[state].pillClassName;
}

export function citationVerificationDescription(
  citation: Citation,
  t: AppTranslate,
): string | null {
  const state = citationVerificationState(citation);
  return state === "verified" ? null : t(PRESENTATION[state].descriptionKey);
}

export function citationVerificationAriaLabel(
  citation: Citation,
  t: AppTranslate,
): string {
  return t("assistant.citationVerification.citationRef", {
    ref: citation.ref,
    unverified: { verified: "false", unverified: "true", unchecked: "unchecked" }[citationVerificationState(citation)],
  });
}

export function CitationVerificationBadge({
  state,
}: {
  state: CitationVerificationDisplayState;
}) {
  const t = useTranslations();
  if (state === "verified") return null;

  const presentation = PRESENTATION[state];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <PillButtonUI
          tone="white"
          size="xs"
          className={`w-fit gap-1 font-sans ${presentation.badgeClassName}`}
        >
          <presentation.Icon className="h-3 w-3" aria-hidden="true" />
          {t(presentation.labelKey)}
        </PillButtonUI>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="z-[220] w-72"
      >
        <span className="block text-xs font-medium text-gray-900">
          {t(presentation.titleKey)}
        </span>
        <span className="mt-1 block text-xs font-normal leading-5 text-gray-600">
          {t(presentation.detailKey)}
        </span>
      </PopoverContent>
    </Popover>
  );
}
