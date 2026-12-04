"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { SuggestedOwner, SuggestedOwnerReason } from "@mike/contracts";
import { useRequestWords } from "./requestFields";

/**
 * Who could take the request: up to three of the matter's own people, in the
 * order the rules give, each with the reasons in words. It is a starting point
 * made in code (never a model), shows no score and no number of open requests,
 * and assigns nobody (docs/request-triage.md, "Who should take it").
 */
export function SuggestedOwnerSection({ suggested }: { suggested: SuggestedOwner }) {
  const t = useTranslations();
  const words = useRequestWords();
  const id = useId();

  const reason = (one: SuggestedOwnerReason): string => {
    switch (one.code) {
      case "level_fits":
        return t("donna.suggest.reason.levelFits", { complexity: words.complexity(one.complexity) });
      case "practice_match":
        return t("donna.suggest.reason.practiceMatch", { practice: one.practice });
      case "practice_other":
        return t("donna.suggest.reason.practiceOther");
      case "practice_no_data":
        return t("donna.suggest.reason.practiceNoData");
      case "load_within":
        return t("donna.suggest.reason.loadWithin");
      case "load_near":
        return t("donna.suggest.reason.loadNear");
      case "load_no_data":
        return t("donna.suggest.reason.loadNoData");
      case "history":
        return t("donna.suggest.reason.history", { count: one.count });
      case "mentor_in_matter":
        return t("donna.suggest.reason.mentorInMatter");
    }
  };

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-2">
      <h4 id={`${id}-title`} className="text-xs font-medium text-gray-900">
        {t("donna.suggest.title")}
      </h4>
      <p className="text-xs text-gray-600">{t("donna.suggest.note")}</p>
      {suggested.options.length === 0 ? (
        <p className="text-sm text-gray-600">{t("donna.suggest.none")}</p>
      ) : (
        <ol className="space-y-2">
          {suggested.options.map((option) => (
            <li key={option.user_id} className="min-w-0 space-y-0.5">
              <p className="break-words text-sm text-gray-900">
                <span className="font-medium">{option.user_label ?? t("requests.person.unknown")}</span>
                {option.level ? <span className="text-gray-600"> · {words.level(option.level)}</span> : null}
                {option.jev ? <span className="text-gray-600"> · {t("donna.suggest.jev")}</span> : null}
              </p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-gray-600">
                {option.reasons.map((one) => (
                  <li key={one.code}>{reason(one)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
