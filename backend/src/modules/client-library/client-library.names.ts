/** The display names of people, for the client library's records (a person who left shows as null). */

import type { Db } from "../../lib/supabase";
import { loadCreatorProfiles } from "../../lib/userLookup";

export async function namesOf(db: Db, ids: readonly (string | null)[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string | null>();
  if (unique.length === 0) return names;
  const profiles = await loadCreatorProfiles(db, unique.map((user_id) => ({ user_id })));
  for (const id of unique) {
    const profile = profiles.get(id);
    names.set(id, profile?.display_name ?? profile?.email ?? null);
  }
  return names;
}
