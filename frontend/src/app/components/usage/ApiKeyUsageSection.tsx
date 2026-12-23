"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { modelDisplayName } from "@mike/client";
import {
  Dropdown,
  DropdownContent,
  DropdownRadioGroup,
  DropdownRadioItem,
  DropdownTrigger,
  GlassCardUI,
  LIQUID_GLASS_FLAT_CLASS,
  PillButtonUI,
  pillButtonUIClassName,
} from "@mike/ui";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsRow } from "@/app/components/settings/SettingsRow";
import { MODEL_API_KEY_FIELDS } from "@/app/components/settings/modelProviders";
import {
  SettingsDescription,
  SettingsLabel,
  SettingsNoticeLine,
} from "@/app/components/settings/SettingsText";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { getApiKeyUsage } from "@/app/lib/mikeApi";
import { describeError } from "@/app/lib/userFacingError";
import {
  everyDay,
  ONE_CENT_MICROS,
  percentOf,
  totalTokens,
  USAGE_PERIODS,
  usagePeriodRange,
  type ApiKeyUsage,
  type ApiKeyUsageRow,
  type UsagePeriod,
} from "@/app/lib/apiKeyUsage";

/** The bars of the chart and of the lists: the interactive ink of the theme. */
const BAR_CLASS = "bg-interactive";

const FEATURE_KEYS = [
  "chat",
  "project_chat",
  "word_chat",
  "tabular_chat",
  "subagent",
  "tabular_extract",
  "tabular_prompt",
  "document_summary",
  "playbook_review",
  "playbook_import",
  "playbook_draft",
  "memory",
  "chat_title",
  "training",
  "radar",
  "client_work",
  "scan_reading",
  "deed_extract",
] as const;

/**
 * The use of AI keys over a period: requests and tokens per day, then by
 * model, provider, key (a person's own use only), feature and, in a firm, by
 * member. A person's own use shows on «Mis llaves de IA»; a firm's use of its
 * own keys, for its owners and administrators, on «Llaves del despacho». The
 * amounts are estimates at the providers' list prices: the provider bills.
 */
export function ApiKeyUsageSection({
  orgId,
  now,
}: {
  /** The firm whose keys' use is shown; null for the person's own use. */
  orgId: string | null;
  /** Today, for tests; days after it are drawn as still to come. */
  now?: Date;
}) {
  const t = useTranslations();
  const [period, setPeriod] = useState<UsagePeriod>("month");
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{
    request: string;
    usage: ApiKeyUsage | null;
    error: { message: string; retryable: boolean } | null;
  } | null>(null);
  const request = `${orgId ?? "own"}|${period}|${attempt}`;

  useEffect(() => {
    const controller = new AbortController();
    getApiKeyUsage({ orgId, ...usagePeriodRange(period) }, controller.signal).then(
      (usage) => setRead({ request, usage, error: null }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const described = describeError(error, {
          fallback: t("settings.apiKeyUsage.loadError"),
        });
        setRead({
          request,
          usage: null,
          error: { message: described.message, retryable: described.retryable },
        });
      },
    );
    return () => controller.abort();
    // `t` changes with the language, which is not a reason to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, period, request]);

  const current = read?.request === request ? read : null;
  const usage = current?.usage ?? null;
  const firm = orgId !== null;

  return (
    <section aria-labelledby="api-key-usage" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <SettingsHeading id="api-key-usage">
          {t(firm ? "settings.apiKeyUsage.firmHeading" : "settings.apiKeyUsage.ownHeading")}
        </SettingsHeading>
        <UsagePeriodMenu value={period} onChange={setPeriod} />
      </div>
      <SettingsDescription>
        {t(firm ? "settings.apiKeyUsage.firmHelp" : "settings.apiKeyUsage.ownHelp")}
      </SettingsDescription>
      <SettingsNoticeLine icon="receipt">
        {t("settings.apiKeyUsage.estimateNotice")}
        {usage?.totals.costPartial ? ` ${t("settings.apiKeyUsage.partialNotice")}` : ""}
        {` ${t("settings.apiKeyUsage.creditsNotice")}`}
      </SettingsNoticeLine>
      {current?.error ? (
        <GlassCardUI>
          <SettingsRow>
            <p className="text-sm text-red-600" role="alert">
              {current.error.message}
            </p>
            {current.error.retryable ? (
              <PillButtonUI
                type="button"
                tone="white"
                size="sm"
                onClick={() => setAttempt((value) => value + 1)}
              >
                {t("settings.apiKeyUsage.retry")}
              </PillButtonUI>
            ) : null}
          </SettingsRow>
        </GlassCardUI>
      ) : usage === null ? (
        <ApiKeyUsageCardsSkeleton />
      ) : (
        <ApiKeyUsageCards usage={usage} now={now} />
      )}
    </section>
  );
}

/** The period menu at the right of the heading. */
function UsagePeriodMenu({
  value,
  onChange,
}: {
  value: UsagePeriod;
  onChange: (value: UsagePeriod) => void;
}) {
  const t = useTranslations();
  const label = (period: UsagePeriod) =>
    t(`settings.apiKeyUsage.period.${period}` as const);
  return (
    <Dropdown>
      <DropdownTrigger asChild>
        <button
          type="button"
          aria-label={t("settings.apiKeyUsage.periodLabel", { period: label(value) })}
          className={pillButtonUIClassName({
            tone: "white",
            size: "xs",
            className: `h-7 shrink-0 gap-1 pr-2 has-[svg]:pl-2.5 ${LIQUID_GLASS_FLAT_CLASS}`,
          })}
        >
          {label(value)}
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-gray-400" />
        </button>
      </DropdownTrigger>
      <DropdownContent align="end" sideOffset={6}>
        <DropdownRadioGroup
          value={value}
          onValueChange={(next) => onChange(next as UsagePeriod)}
        >
          {USAGE_PERIODS.map((option) => (
            <DropdownRadioItem key={option} value={option}>
              {label(option)}
            </DropdownRadioItem>
          ))}
        </DropdownRadioGroup>
      </DropdownContent>
    </Dropdown>
  );
}

/** How a row's numbers are written in the person's language. */
function useUsageText() {
  const t = useTranslations();
  const format = useFormatter();
  const tokens = (value: number) =>
    format.number(value, { notation: "compact", maximumFractionDigits: 1 });
  const dollars = (micros: number) =>
    format.number(micros / 1_000_000, {
      style: "currency",
      currency: "USD",
      currencyDisplay: "code",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const credits = (value: number) =>
    t("settings.apiKeyUsage.credits", { credits: format.number(value, { maximumFractionDigits: 1 }) });
  /** «4.8 mil tokens», «3.5 créditos de LandingAI», or both. */
  const amounts = (row: ApiKeyUsageRow) => {
    const counted = t("settings.apiKeyUsage.rowTokens", { tokens: tokens(totalTokens(row)) });
    if (!row.credits) return counted;
    return totalTokens(row) ? `${counted}, ${credits(row.credits)}` : credits(row.credits);
  };
  /** «12 solicitudes, 4.8 mil tokens». */
  const activity = (row: ApiKeyUsageRow) =>
    t("settings.apiKeyUsage.activity", {
      requests: row.requests,
      amounts: amounts(row),
    });
  /**
   * «unos USD 2.50 a precio de lista», or null for usage with no known price.
   * Usage only partly on priced models counts the priced part alone, so its
   * amount is a floor; under a cent a floor says nothing, so the amount names
   * what it covers instead.
   */
  const listPrice = (row: ApiKeyUsageRow, about = false): string | null => {
    if (row.costMicros === null) return null;
    const underCent = row.costMicros > 0 && row.costMicros < ONE_CENT_MICROS;
    const amount = underCent
      ? t("settings.apiKeyUsage.underCent", { amount: dollars(ONE_CENT_MICROS) })
      : dollars(row.costMicros);
    if (!row.costPartial)
      return t(about ? "settings.apiKeyUsage.costAbout" : "settings.apiKeyUsage.cost", { amount });
    return underCent
      ? t("settings.apiKeyUsage.costPricedOnly", { amount })
      : t("settings.apiKeyUsage.costAtLeast", { amount });
  };
  /** A UTC day as the chart's axis writes it: «9 dic». */
  const day = (key: string) => {
    const date = new Date(key.length === 10 ? `${key}T00:00:00Z` : key);
    if (Number.isNaN(date.getTime())) return key;
    return format.dateTime(date, { day: "numeric", month: "short", timeZone: "UTC" });
  };
  return { t, amounts, activity, listPrice, day };
}

export function ApiKeyUsageCards({
  usage,
  now,
}: {
  usage: ApiKeyUsage;
  now?: Date;
}) {
  const { t } = useUsageText();
  const hasUsage = usage.totals.requests > 0;
  const firm = usage.scope === "firm_keys";
  const providerNames = new Map<string, string>(
    MODEL_API_KEY_FIELDS.map((field) => [
      field.provider,
      field.provider === "custom" ? t("settings.modelProviders.customEndpoint") : field.name,
    ]),
  );
  providerNames.set("landingai", "LandingAI");
  const keySourceName = (key: string) =>
    key === "user"
      ? t("settings.apiKeyUsage.keySource.user")
      : key === "org"
        ? t("settings.apiKeyUsage.keySource.org")
        : key === "env"
          ? t("settings.apiKeyUsage.keySource.env")
          : key;
  const featureName = (key: string) =>
    (FEATURE_KEYS as readonly string[]).includes(key)
      ? t(`settings.apiKeyUsage.feature.${key as (typeof FEATURE_KEYS)[number]}` as const)
      : key;
  return (
    <div className="space-y-3">
      <DailyUsage usage={usage} now={now} />
      {hasUsage ? (
        <>
          <BreakdownList
            title={t("settings.apiKeyUsage.byModel")}
            rows={usage.byModel.map((row) => ({
              ...row,
              // A model billed in credits is shown by its id: it has no display name.
              label:
                row.credits > 0 && totalTokens(row) === 0 ? row.key : modelDisplayName(row.key) || row.key,
            }))}
          />
          <BreakdownList
            title={t("settings.apiKeyUsage.byProvider")}
            rows={usage.byProvider.map((row) => ({ ...row, label: providerNames.get(row.key) ?? row.key }))}
          />
          {!firm && usage.byKeySource.length > 1 ? (
            <BreakdownList
              title={t("settings.apiKeyUsage.byKey")}
              rows={usage.byKeySource.map((row) => ({ ...row, label: keySourceName(row.key) }))}
            />
          ) : null}
          <BreakdownList
            title={t("settings.apiKeyUsage.byFeature")}
            rows={usage.byFeature.map((row) => ({ ...row, label: featureName(row.key) }))}
          />
          {firm ? (
            <BreakdownList
              title={t("settings.apiKeyUsage.byMember")}
              rows={usage.byMember.map((row) => ({
                ...row,
                label: row.name ?? row.email ?? t("settings.apiKeyUsage.formerMember"),
              }))}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * One bar per UTC day of the range, sized by tokens, or by credits when the
 * period has no tokens. Days still to come are drawn fainter than days with
 * nothing on them.
 */
function DailyUsage({ usage, now = new Date() }: { usage: ApiKeyUsage; now?: Date }) {
  const { t, activity, listPrice, day } = useUsageText();
  const total = usage.totals;
  const days = total.requests > 0 ? everyDay(usage) : [];
  const peak = Math.max(0, ...days.map(totalTokens));
  const peakCredits = Math.max(0, ...days.map((entry) => entry.credits));
  const first = days[0];
  const last = days[days.length - 1];
  const today = now.toISOString().slice(0, 10);
  const cost = listPrice(total, true);
  // Past a month the bars must fit a phone (90 at 390 px), so they drop the gap and fill their slot.
  const dense = days.length > 31;
  return (
    <GlassCardUI>
      <SettingsRow layout="stacked">
        <SettingsLabel>{t("settings.apiKeyUsage.daily")}</SettingsLabel>
        <SettingsDescription>
          {total.requests > 0
            ? cost
              ? t("settings.apiKeyUsage.totalWithCost", { activity: activity(total), cost })
              : t("settings.apiKeyUsage.total", { activity: activity(total) })
            : t("settings.apiKeyUsage.none")}
        </SettingsDescription>
        {first && last ? (
          <>
            <ol aria-label={t("settings.apiKeyUsage.chartLabel")} className={`flex h-24 items-end ${dense ? "gap-px" : "gap-1"}`}>
              {days.map((entry) => {
                // A day of LandingAI alone has no tokens to size by: it still shows.
                const share = peak === 0 ? percentOf(entry.credits, peakCredits) : percentOf(totalTokens(entry), peak);
                const height = share || (entry.credits > 0 ? 4 : 0);
                const ahead = entry.key.slice(0, 10) > today;
                const amount = listPrice(entry);
                const label = ahead
                  ? t("settings.apiKeyUsage.dayAhead", { day: day(entry.key) })
                  : amount
                    ? t("settings.apiKeyUsage.dayWithCost", { day: day(entry.key), activity: activity(entry), cost: amount })
                    : t("settings.apiKeyUsage.dayActivity", { day: day(entry.key), activity: activity(entry) });
                return (
                  <li
                    key={entry.key}
                    title={label}
                    className="flex h-full min-w-0 flex-1 items-end justify-center"
                  >
                    <span className="sr-only">{label}</span>
                    <span
                      aria-hidden="true"
                      data-ahead={ahead || undefined}
                      className={`block ${dense ? "w-full" : "w-3/5"} max-w-3 rounded-full ${
                        height > 0 ? BAR_CLASS : ahead ? "bg-gray-100" : "bg-gray-200"
                      }`}
                      style={{ height: height > 0 ? `${Math.max(height, 4)}%` : "2px" }}
                    />
                  </li>
                );
              })}
            </ol>
            <div className="flex justify-between text-xs text-gray-500">
              <span>{day(first.key)}</span>
              <span>{day(last.key)}</span>
            </div>
          </>
        ) : null}
      </SettingsRow>
    </GlassCardUI>
  );
}

/** Rows compared by tokens (the bar), each with its cost at list price. */
function BreakdownList({
  title,
  rows,
}: {
  title: string;
  rows: (ApiKeyUsageRow & { label: string })[];
}) {
  const { amounts, listPrice } = useUsageText();
  if (rows.length === 0) return null;
  const peak = Math.max(0, ...rows.map(totalTokens));
  return (
    <GlassCardUI>
      <SettingsRow layout="stacked">
        <SettingsLabel>{title}</SettingsLabel>
        <ul className="space-y-3">
          {rows.map((row) => {
            const amount = listPrice(row);
            return (
              <li key={row.key} className="space-y-1">
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="min-w-0 break-words text-sm text-gray-700 [overflow-wrap:anywhere]">
                    {row.label}
                  </span>
                  <span className="text-sm tabular-nums text-gray-500">
                    {amounts(row)}
                    {amount ? `, ${amount}` : ""}
                  </span>
                </div>
                {/* Credits alone have no tokens: an empty bar would read as no use. */}
                {totalTokens(row) === 0 && row.credits > 0 ? null : (
                  <div
                    aria-hidden="true"
                    className="h-1 w-full overflow-hidden rounded-full bg-gray-200"
                  >
                    <div
                      className={`h-full rounded-full ${BAR_CLASS}`}
                      style={{ width: `${percentOf(totalTokens(row), peak)}%` }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </SettingsRow>
    </GlassCardUI>
  );
}

/** The cards' loading state: the daily chart and two breakdowns. */
export function ApiKeyUsageCardsSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" data-testid="api-key-usage-loading">
      <GlassCardUI>
        <SettingsRow layout="stacked">
          <SkeletonLine className="h-3.5 w-24" />
          <SkeletonLine className="w-full max-w-xs" />
          <div className="flex h-24 items-end gap-1">
            {Array.from({ length: 30 }, (_, index) => (
              <div key={index} className="flex h-full min-w-0 flex-1 items-end justify-center">
                <span className="block h-[2px] w-3/5 max-w-3 rounded-full bg-gray-200" />
              </div>
            ))}
          </div>
          <div className="flex justify-between">
            <SkeletonLine className="h-3 w-10" />
            <SkeletonLine className="h-3 w-10" />
          </div>
        </SettingsRow>
      </GlassCardUI>
      {[0, 1].map((card) => (
        <GlassCardUI key={card}>
          <SettingsRow layout="stacked">
            <SkeletonLine className="h-3.5 w-20" />
            <div className="space-y-3">
              {[0, 1].map((row) => (
                <div key={row} className="space-y-1">
                  <div className="flex justify-between gap-3">
                    <SkeletonLine className="h-3.5 w-32" />
                    <SkeletonLine className="h-3.5 w-36" />
                  </div>
                  <div className="h-1 w-full rounded-full bg-gray-200" />
                </div>
              ))}
            </div>
          </SettingsRow>
        </GlassCardUI>
      ))}
    </div>
  );
}
