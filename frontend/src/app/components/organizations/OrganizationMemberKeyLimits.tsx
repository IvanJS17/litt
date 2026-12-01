"use client";

import { useCallback, useEffect, useState } from "react";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import { SettingsHeading } from "@/app/components/settings/SettingsHeading";
import { SettingsDescription } from "@/app/components/settings/SettingsText";
import {
  getFirmKeyUsage,
  listOrgMembers,
  setMemberFirmKeyLimit,
  type OrgMember,
} from "@/app/lib/mikeApi";
import { describeError, notifyError } from "@/app/lib/userFacingError";
import { GlassCardUI, InputUI, PillButtonUI } from "@mike/ui";
import type { FirmKeyUsage } from "@mike/contracts";
import { useTranslations } from "next-intl";

// The monthly limit of jobs each member may run with the firm's key. It is
// the owners' and administrators' to read and set; the page that mounts it
// shows it to nobody else. The limit is in jobs, not in money.

const MAX_LIMIT = 1_000_000;

/** An empty box is «no limit»; otherwise whole digits from 0 to the maximum. */
function parseLimit(text: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!/^\d{1,7}$/.test(trimmed)) return { ok: false };
  const value = Number(trimmed);
  return value <= MAX_LIMIT ? { ok: true, value } : { ok: false };
}

// The firm's members list orders people owners, then administrators, then
// members, each by name; the server's order is not one, so the rows follow it.
const ROLE_ORDER: Record<string, number> = { owner: 0, admin: 1, member: 2 };

type Loaded = { members: OrgMember[]; usage: FirmKeyUsage };

export function OrganizationMemberKeyLimits({
  orgId,
  viewerIsOwner = false,
}: {
  orgId: string;
  /** The owner's own limit is the owner's to set: an administrator sees it without the edit. */
  viewerIsOwner?: boolean;
}) {
  const t = useTranslations("organizations.organizationMemberKeyLimits");
  const mfa = useMfaStepUp();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ userId: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [members, usage] = await Promise.all([
        listOrgMembers(orgId),
        getFirmKeyUsage(orgId),
      ]);
      setLoaded({ members, usage });
    } catch (error) {
      setLoadError(describeError(error, { fallback: t("loadError") }).message);
    }
  }, [orgId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(userId: string, monthlyLimit: number | null) {
    setSaving(true);
    try {
      const stored = await mfa.run(() =>
        setMemberFirmKeyLimit(orgId, userId, monthlyLimit),
      );
      setLoaded((current) =>
        current
          ? {
              ...current,
              usage: {
                ...current.usage,
                members: current.usage.members.map((row) =>
                  row.user_id === userId
                    ? { ...row, monthly_limit: stored.monthly_limit }
                    : row,
                ),
              },
            }
          : current,
      );
      setEditing(null);
    } catch (error) {
      notifyError(error, { action: t("saveAction") });
    } finally {
      setSaving(false);
    }
  }

  const heading = (
    <>
      <SettingsHeading id="org-member-key-limits">{t("heading")}</SettingsHeading>
      <SettingsDescription>{t("intro")}</SettingsDescription>
    </>
  );

  if (loadError)
    return (
      <section aria-labelledby="org-member-key-limits" className="space-y-3">
        {heading}
        <div className="space-y-3" role="alert">
          <p className="text-sm text-red-600">{loadError}</p>
          <PillButtonUI tone="white" size="sm" onClick={() => void load()}>
            {t("tryAgain")}
          </PillButtonUI>
        </div>
      </section>
    );

  const names = new Map(
    (loaded?.members ?? []).map((member) => [member.user_id, member]),
  );
  const nameOf = (userId: string) => {
    const member = names.get(userId);
    return member?.display_name || member?.email || userId;
  };
  const rows = [...(loaded?.usage.members ?? [])].sort(
    (a, b) =>
      (ROLE_ORDER[names.get(a.user_id)?.role ?? "member"] ?? 2) -
        (ROLE_ORDER[names.get(b.user_id)?.role ?? "member"] ?? 2) ||
      nameOf(a.user_id).localeCompare(nameOf(b.user_id)) ||
      (names.get(a.user_id)?.email ?? "").localeCompare(names.get(b.user_id)?.email ?? ""),
  );

  return (
    <section aria-labelledby="org-member-key-limits" className="space-y-3">
      {heading}
      {loaded === null ? (
        <GlassCardUI>
          <div data-testid="member-key-limits-loading" className="space-y-1 py-1">
            {[0, 1, 2].map((index) => (
              <div key={index} className="space-y-2 px-4 py-3">
                <span className="block h-4 w-40 max-w-full animate-pulse rounded bg-gray-200" />
                <span className="block h-3 w-56 max-w-full animate-pulse rounded bg-gray-200" />
              </div>
            ))}
          </div>
        </GlassCardUI>
      ) : loaded.usage.members.length === 0 ? (
        <SettingsDescription>{t("noMembers")}</SettingsDescription>
      ) : (
        <GlassCardUI>
          <ul className="divide-y divide-gray-100">
            {rows.map((row) => {
              const member = names.get(row.user_id);
              const name = member?.display_name || member?.email || row.user_id;
              const isEditing = editing?.userId === row.user_id;
              const parsed = isEditing ? parseLimit(editing.text) : null;
              const inputId = `member-key-limit-${row.user_id}`;
              return (
                <li
                  key={row.user_id}
                  aria-label={name}
                  className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                    <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">
                      {name}
                    </p>
                    {member?.display_name && member.email ? (
                      <p className="text-sm text-gray-600 [overflow-wrap:anywhere]">
                        {member.email}
                      </p>
                    ) : null}
                    <p className="text-sm text-gray-600">
                      {t("jobsThisMonth", { count: row.jobs })}
                    </p>
                  </div>
                  {isEditing && parsed ? (
                    <div className="min-w-0 basis-64 space-y-2">
                      <label
                        htmlFor={inputId}
                        className="block text-sm font-medium text-gray-700"
                      >
                        {t("limitLabel", { name })}
                      </label>
                      <InputUI
                        id={inputId}
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder={t("noLimit")}
                        value={editing.text}
                        aria-invalid={!parsed.ok}
                        aria-describedby={`${inputId}-help`}
                        disabled={saving}
                        onChange={(event) =>
                          setEditing({ userId: row.user_id, text: event.target.value })
                        }
                      />
                      <p
                        id={`${inputId}-help`}
                        className={
                          parsed.ok
                            ? "text-xs text-gray-500"
                            : "text-xs text-[var(--litt-danger-text)]"
                        }
                      >
                        {parsed.ok ? t("limitHelp") : t("limitInvalid")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <PillButtonUI
                          tone="black"
                          size="sm"
                          disabled={!parsed.ok || saving}
                          onClick={() => parsed.ok && void save(row.user_id, parsed.value)}
                        >
                          {t("save")}
                        </PillButtonUI>
                        {row.monthly_limit !== null ? (
                          <PillButtonUI
                            tone="white"
                            size="sm"
                            disabled={saving}
                            onClick={() => void save(row.user_id, null)}
                          >
                            {t("remove")}
                          </PillButtonUI>
                        ) : null}
                        <PillButtonUI
                          tone="white"
                          size="sm"
                          disabled={saving}
                          onClick={() => setEditing(null)}
                        >
                          {t("cancel")}
                        </PillButtonUI>
                      </div>
                    </div>
                  ) : (
                    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
                      <span className="text-sm text-gray-900">
                        {row.monthly_limit === null
                          ? t("noLimit")
                          : t("limitOf", { count: row.monthly_limit })}
                      </span>
                      {member?.role === "owner" && !viewerIsOwner ? (
                        <span className="text-xs text-gray-500">{t("ownerOnly")}</span>
                      ) : (
                      <PillButtonUI
                        tone="white"
                        size="sm"
                        aria-label={t("editLimit", { name })}
                        disabled={saving}
                        onClick={() =>
                          setEditing({
                            userId: row.user_id,
                            text: row.monthly_limit === null ? "" : String(row.monthly_limit),
                          })
                        }
                      >
                        {t("change")}
                      </PillButtonUI>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </GlassCardUI>
      )}
      {mfa.popup}
    </section>
  );
}
