// The Word add-in's adapter onto the model catalog it shares with the web app
// (@mike/client, packages/client/src/modelCatalog.ts). The
// catalog, router Model Selections, picker rows and availability rules all
// live there; only what is specific to the add-in is here: its key status is
// the ACTIVE workspace's flat boolean map (GET /user/api-keys in Personal,
// the firm's `effective` answer in a firm; see getWorkspaceKeys), and an unknown status (null, the
// preflight failed even after a retry) fails open.
//
// Imported from the pure types module (not the API client, whose runtime
// imports include the add-in's network layer) so this module's compile graph
// stays free of Office globals and add-in-only packages: tests in
// frontend/src/wordAddin import this file across packages.
import {
  isModelAvailable as isModelAvailableForKeys,
  noModelsReason as noModelsReasonForKeys,
  unavailableModelMessage as unavailableModelMessageForKeys,
  type NoModelsOrganization,
  type NoModelsReason,
  type ProviderKeyStates,
  type RouterSelections,
} from "@mike/client";
import type { ApiKeyStatus } from "../types";

/** GET /user/api-keys' flat map in the shape the shared rules read. */
export function providerKeyStates(status: ApiKeyStatus): ProviderKeyStates {
  const { sources = {}, enabled = {}, ...configured } = status;
  const providers = new Set([
    ...Object.keys(configured),
    ...Object.keys(enabled),
  ]) as Set<keyof typeof enabled>;
  return Object.fromEntries(
    [...providers].map((provider) => [
      provider,
      {
        configured: configured[provider as keyof typeof configured] === true,
        enabled: enabled[provider],
        // Where the key comes from: a firm's status says "org", which is what lets an empty picker
        // tell the person to ask the firm's administrators and not to open their own keys.
        source: sources[provider] ?? null,
      },
    ]),
  );
}

export function isModelAvailable(
  modelId: string,
  status: ApiKeyStatus | null,
): boolean {
  // Unknown status fails OPEN: the backend authoritatively rejects a model
  // it cannot serve, so blocking sends here on a flaky WKWebView request
  // would brick the composer for requests the backend would happily accept.
  return !status || isModelAvailableForKeys(modelId, providerKeyStates(status));
}

/** Why the composer cannot send with a model the picker does not offer. */
export function unavailableModelMessage(
  modelId: string,
  status: ApiKeyStatus | null,
): string {
  return unavailableModelMessageForKeys(
    modelId,
    status ? providerKeyStates(status) : {},
  );
}

/** Why the picker is empty. */
export function noModelsReason(
  status: ApiKeyStatus | null,
  selections: Partial<RouterSelections>,
  organization?: NoModelsOrganization | null,
): NoModelsReason {
  return noModelsReasonForKeys(
    status ? providerKeyStates(status) : null,
    selections,
    organization,
  );
}
