"use client";

import { useTranslations } from "next-intl";
import type { MatterRequestComplexity, RetainerPanelObservation } from "@mike/contracts";
import { useRequestWords } from "@/app/components/requests/requestFields";

/**
 * The sentence of one observation of the partner's panel: a fixed template with
 * the two numbers that support it. Shared by the panel and by "Mis igualas", so
 * both say the same thing in the same words.
 */
export function usePanelObservation() {
  const t = useTranslations();
  const words = useRequestWords();
  return (entry: RetainerPanelObservation): string => {
    const values = { direction: entry.direction, from: entry.from, to: entry.to };
    switch (entry.kind) {
      case "received":
        return t("retainerPanel.observation.received", values);
      case "median_days":
        return t("retainerPanel.observation.medianDays", values);
      case "type":
        return t("retainerPanel.observation.type", { ...values, type: words.type({ name: entry.name ?? null, seed_key: entry.seed_key ?? null }) });
      default:
        return t("retainerPanel.observation.complexity", { ...values, complexity: words.complexity(entry.complexity as MatterRequestComplexity) });
    }
  };
}
