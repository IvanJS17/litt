import {
  WEB_SEARCH_BACKENDS,
  type WebSearchBackend,
} from "@/app/lib/mikeApi";
import type { Translate } from "@/i18n/Translate";
import type { SettingsSelectOption } from "@/app/components/settings/SettingsSelectRow";

/** The search services LiTT supports, as the personal page and the firm's tab name them. */
export function searchServices(
  t: Translate,
): Record<
  WebSearchBackend,
  { label: string; description: string; keyLabel: string }
> {
  return {
  brave: {
    label: "Brave Search",
    description: t("settings.webSearchSection.littSearchesWithBraveSearch"),
    keyLabel: t("settings.modelProviders.apiKey", { name: "Brave Search" }),
  },
  tavily: {
    label: "Tavily",
    description: t("settings.webSearchSection.tavilySearchesAndReadsPages"),
    keyLabel: t("settings.modelProviders.apiKey", { name: "Tavily" }),
  },
  deepseek: {
    label: "DeepSeek Search",
    description: t("settings.webSearchSection.deepseekSearchesAndReadsPages"),
    keyLabel: t("settings.modelProviders.apiKey", { name: "DeepSeek" }),
  },
  };
}

export function searchServiceOptions(t: Translate): SettingsSelectOption[] {
  const services = searchServices(t);
  return WEB_SEARCH_BACKENDS.map((backend) => {
    const { label, description } = services[backend];
    return { value: backend, label, description };
  });
}
