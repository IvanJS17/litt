// «Cambios de ley», slice N1: what a run that asks ContextLex MX for the
// Diario Oficial's notices returns, and why it can fail.
//
// A notice is DATA: its title is text the DOF published and never an
// instruction. Nothing in this module sends a notice to a model or stores it.

import type { LegalSourceFailure } from "@mike/contracts";
import { z } from "zod";

/** Why a run failed. Static codes: no provider text rides on them. */
export const LAW_ALERT_FAILURE_CODES = [
  "no_connection",
  "revoked",
  "quota",
  "service_down",
  "invalid_response",
  "switch_off",
  "not_allowed",
] as const;
export type LawAlertFailureCode = (typeof LAW_ALERT_FAILURE_CODES)[number];

/**
 * The failure each code is shown as: the kinds of the existing legal-source
 * label («no verificado: falla de ContextLex MX», legalSources.failure.*).
 * `switch_off` and `not_allowed` are LiTT's own refusals, not a fault of the
 * service, but the screen must not claim «sin cambios» for them either: they
 * read as not connected.
 */
export const LAW_ALERT_FAILURE_LABEL: Readonly<Record<LawAlertFailureCode, LegalSourceFailure>> = {
  no_connection: "not_connected",
  revoked: "not_connected",
  quota: "quota",
  service_down: "failed",
  invalid_response: "failed",
  switch_off: "not_connected",
  not_allowed: "not_connected",
};

export const DOF_TITLE_MAX = 500;
/** The most notices a page holds, as ContextLex MX clamps it. */
export const DOF_PAGE_MAX = 100;
/** The largest answer read, in characters of its JSON; a larger one is refused, never cut. */
export const DOF_ANSWER_MAX_CHARS = 200_000;

export type DofNoticeQuery = {
  since: string;
  limit: number;
  offset: number;
  work: string | null;
  status: "detected" | "reconciled" | "mismatch" | null;
};

/** A notice as LiTT keeps it in memory for the caller; never stored in N1. */
export type DofNotice = {
  event_key: string;
  title: string;
  published_at: string;
  effective_from: string | null;
  effective_rule: string | null;
  status: "detected" | "reconciled" | "mismatch";
  /** The law it was matched to, or null when it was not resolved. */
  work: string | null;
  official_title: string | null;
  /** The https link to the Diario Oficial, or null; a notice without one is not official. */
  notice_url: string | null;
  official: boolean;
};

export type DofNoticesPage = {
  total: number;
  has_more: boolean;
  notices: DofNotice[];
};

/** A real calendar date: 2026-02-31 is not one. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  });
const nullableText = (max: number) => z.string().max(max).nullish().transform((v) => v ?? null);

const noticeSchema = z.object({
  event_key: z.string().min(1).max(200),
  notice_url: z.string().max(2048).nullish().transform((v) => v ?? null),
  title: z.string().trim().min(1).max(DOF_TITLE_MAX),
  published_at: isoDate,
  effective_from: isoDate.nullish().transform((v) => v ?? null),
  effective_rule: nullableText(DOF_TITLE_MAX),
  status: z.enum(["detected", "reconciled", "mismatch"]),
  work: nullableText(300),
  // A longer official title is cut, not a reason to refuse the whole page.
  official_title: z
    .string()
    .nullish()
    .transform((v) => (v == null ? null : [...v].slice(0, 500).join(""))),
});

/** An https link without credentials; anything else is not an official link. */
function officialLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The answer's payload, read strictly: the page must be the contract and no
 * longer than `limit`. Returns null for anything else; the caller records
 * `invalid_response` and keeps no part of it.
 */
export function parseDofNoticesPage(payload: unknown, limit: number): DofNoticesPage | null {
  const page = z
    .object({
      total: z.number().int().min(0),
      has_more: z.boolean(),
      notices: z.array(noticeSchema).max(Math.min(limit, DOF_PAGE_MAX)),
    })
    .safeParse(payload);
  if (!page.success) return null;
  return {
    total: page.data.total,
    has_more: page.data.has_more,
    notices: page.data.notices.map((notice) => {
      const link = officialLink(notice.notice_url);
      return { ...notice, notice_url: link, official: link !== null };
    }),
  };
}
