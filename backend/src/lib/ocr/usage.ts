// What LandingAI spent, filed with the use of AI keys (docs/ai-key-usage.md).
// LandingAI bills in credits, not tokens.

import { safeError } from "../safeError";
import { log } from "../log";
import { keySourceFor } from "../llm/registry";
import { recordCreditUsage } from "../llm/usageRecorder";
import { getEffectiveApiKeys } from "../providerCredentials/index";
import type { Db } from "../supabase";

/**
 * USD 0.01 a credit on the Explore and Team plans, US and EU regions;
 * Enterprise plans have their own price
 * (https://docs.landing.ai/ade/ade-pricing, checked 2026-12-22).
 */
export const LANDINGAI_USD_MICROS_PER_CREDIT = 10_000;

/** The features LandingAI's credits are filed under. */
export type LandingAiSurface = "scan_reading" | "deed_extract";

/**
 * File the credits of one LandingAI answer under the person who started the
 * work, the workspace of the content and whose key `resolveScanKey` gives for
 * them. Call it once for every answer that reports credits, kept or not: they
 * are spent. Never throws.
 */
export async function recordLandingAiUsage(
  db: Db,
  args: { userId: string; orgId: string | null; surface: LandingAiSurface; model: string; credits: number },
): Promise<void> {
  if (!(args.credits > 0)) return;
  try {
    const source = keySourceFor(await getEffectiveApiKeys(args.userId, args.orgId, db), "landingai");
    // The key was removed while the answer was coming: whose it was is unknown.
    if (source === "deployment") return;
    recordCreditUsage({
      context: { userId: args.userId, orgId: args.orgId, surface: args.surface },
      provider: "landingai",
      model: args.model,
      keySource: source,
      credits: args.credits,
    });
  } catch (error) {
    log.warn("usage", "could not count LandingAI credits", safeError(error));
  }
}
