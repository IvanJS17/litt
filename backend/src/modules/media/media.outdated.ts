/**
 * A picture or a voice note that was saved before the firm set up its reading (the Donna model, the key) keeps the
 * reason it had when it was saved. When that reason no longer holds, the page says so, and that a new version is how
 * it gets read: nothing here re-queues a job (a reading goes through the same rules only when a version is stored:
 * the firm's key, rule 7, the daily cap, the audit). Reads only; a failed lookup says nothing is outdated.
 */

import { modelReadsImages } from "../../lib/llm";
import { getFirmOwnApiKeys } from "../../lib/providerCredentials/index";
import { pickTranscriptionKey } from "../../lib/media/transcription";
import type { Db } from "../../lib/supabase";
import { resolveDonnaChannelRoute } from "../client-profile/client-profile.service";
import type { MediaDeps } from "./media.read";
import type { MediaKind, MediaReason } from "./media.shared";

/** The reasons that depend on what the firm has configured (and so can stop being true). */
const SETUP_REASONS: ReadonlySet<MediaReason> = new Set(["no_donna_model", "no_firm_key", "no_vision", "no_transcription_key"]);

export async function causeNoLongerHolds(
  db: Db,
  args: { kind: MediaKind; reason: MediaReason | null; orgId: string | null; userId: string },
  deps: Pick<MediaDeps, "resolveRoute" | "firmKeys"> = {},
): Promise<boolean> {
  const { kind, reason, orgId, userId } = args;
  if (!reason || !orgId || !SETUP_REASONS.has(reason)) return false;
  try {
    if (kind === "audio") {
      return reason === "no_transcription_key" && pickTranscriptionKey(await (deps.firmKeys ?? getFirmOwnApiKeys)(orgId, db)) !== null;
    }
    if (reason === "no_transcription_key") return false;
    const routed = await (deps.resolveRoute ?? resolveDonnaChannelRoute)(db, { userId, orgId });
    if (!routed.ok) return false;
    // A reading would now get past the setup: the model and key resolve and the model reads pictures.
    return routed.ok && modelReadsImages(routed.data.route.model);
  } catch {
    return false;
  }
}
