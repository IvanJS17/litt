// What the active workspace can run on, as both clients read it.
//
// Personal work runs on the caller's own keys (GET /user/api-keys). Work in an
// organization runs on the organization's, with the caller's beneath only where
// the organization allows it (GET /orgs/:id/api-keys, field `effective`: the
// server applies `allow_personal_keys`, clients never recompute it). The web
// app and the Word add-in read the same answer; the server still governs every
// request.
import {
  ROUTER_SLUGS,
  type ProviderKeyStates,
  type RouterSelections,
} from "./modelCatalog";

/** The per-router model lists as the pickers' `RouterSelections`. */
export function routerSelectionsFromLists(
  lists: Partial<Record<string, unknown>> | null | undefined,
): RouterSelections {
  return Object.fromEntries(
    ROUTER_SLUGS.map((slug) => {
      const models = lists?.[slug];
      return [
        slug,
        Array.isArray(models)
          ? models.filter((model): model is string => typeof model === "string")
          : [],
      ];
    }),
  ) as RouterSelections;
}

/** Providers whose key can serve chat models, as `GET …/api-keys` names them. */
const CHAT_KEY_PROVIDERS: readonly string[] = [
  "claude",
  "gemini",
  "openai",
  "mistral",
  ...ROUTER_SLUGS,
];

/**
 * Whether at least one usable chat-model key exists in this workspace: a key
 * that is configured and not switched off. A status the client could not read
 * (null) is "unknown", never "none".
 */
export function hasUsableModelKey(
  keys: ProviderKeyStates | null | undefined,
): boolean | null {
  if (!keys) return null;
  return CHAT_KEY_PROVIDERS.some(
    (provider) => keys[provider]?.configured && keys[provider]?.enabled !== false,
  );
}

/** What the missing-key banner says and offers in the active workspace. */
export type MissingKeyAudience =
  /** Personal workspace: the person's own keys, configurable on the web. */
  | "personal"
  /** A firm's workspace and the person administers it: can add the firm key. */
  | "firm-admin"
  /** A firm's workspace and someone else administers it: ask them. */
  | "firm-member";

export function missingKeyAudience(
  inOrganization: boolean,
  canManage: boolean,
): MissingKeyAudience {
  if (!inOrganization) return "personal";
  return canManage ? "firm-admin" : "firm-member";
}
