import type {
  ApiKeyName,
  CommitteeModel,
  ConfiguredModel,
  Provider,
  UserApiKeys,
} from "./types";
import { trimChars } from "../modelJsonFence";
import type { ProviderKeySource } from "./providerErrors";

// Deployment-declared models. The static catalog in models.ts covers the
// hosted providers Mike ships with; this registry is how an operator adds a
// self-hosted or third-party endpoint (and, in a later change, committees)
// without a code change. Everything is read from one env var so the
// configuration travels with the deployment rather than the database.

type ModelRegistryConfig = {
  models: ConfiguredModel[];
  committees: CommitteeModel[];
};

// LiTT governed BYOK (ledger 16.3): DeepSeek and OpenCode Zen are offered as
// fixed-host entries on the OpenAI-compatible adapter. The host is part of
// the code, never of a user setting; the key is the user's (or the firm's)
// saved key for that company, chosen like any other credential. An operator
// declaration with the same id replaces the built-in one.
const DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1";
// https://opencode.ai/docs/zen/ — "Endpoints", @ai-sdk/openai-compatible rows.
const OPENCODE_ZEN_BASE_URL = "https://opencode.ai/inference/openai/v1";

export const BUILTIN_COMPATIBLE_MODELS: readonly ConfiguredModel[] = [
  {
    id: "deepseek/deepseek-chat",
    label: "DeepSeek Chat",
    provider: "openai-compatible",
    location: "cloud",
    apiModel: "deepseek-chat",
    baseUrl: DEEPSEEK_BASE_URL,
    apiKeyProvider: "deepseek",
  },
  {
    id: "deepseek/deepseek-reasoner",
    label: "DeepSeek Reasoner",
    provider: "openai-compatible",
    location: "cloud",
    apiModel: "deepseek-reasoner",
    baseUrl: DEEPSEEK_BASE_URL,
    apiKeyProvider: "deepseek",
  },
  {
    id: "opencode-zen/deepseek-v4-pro",
    label: "DeepSeek V4 Pro (OpenCode Zen)",
    provider: "openai-compatible",
    location: "cloud",
    apiModel: "deepseek-v4-pro",
    baseUrl: OPENCODE_ZEN_BASE_URL,
    apiKeyProvider: "opencode-zen",
  },
  {
    id: "opencode-zen/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash (OpenCode Zen)",
    provider: "openai-compatible",
    location: "cloud",
    apiModel: "deepseek-v4.1-flash",
    baseUrl: OPENCODE_ZEN_BASE_URL,
    apiKeyProvider: "opencode-zen",
  },
];

function withBuiltins(config: ModelRegistryConfig): ModelRegistryConfig {
  const declared = new Set(config.models.map((model) => model.id));
  return {
    ...config,
    models: [
      ...config.models,
      ...BUILTIN_COMPATIBLE_MODELS.filter((model) => !declared.has(model.id)),
    ],
  };
}

const EMPTY_CONFIG: ModelRegistryConfig = withBuiltins({
  models: [],
  committees: [],
});

let cached: ModelRegistryConfig | undefined;

export function loadModelRegistry(): ModelRegistryConfig {
  if (cached) return cached;

  const raw = process.env.MIKE_MODEL_CONFIG_JSON?.trim();
  if (!raw) {
    cached = EMPTY_CONFIG;
    return cached;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `MIKE_MODEL_CONFIG_JSON is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const record =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  cached = withBuiltins({
    models: Array.isArray(record.models)
      ? record.models.flatMap((value) => {
          const model = parseConfiguredModel(value);
          return model ? [model] : [];
        })
      : [],
    committees: Array.isArray(record.committees)
      ? record.committees.filter(isCommitteeModel)
      : [],
  });
  return cached;
}

/** Test seam — the registry is otherwise parsed once per process. */
export function resetModelRegistryCache(): void {
  cached = undefined;
}

export function getConfiguredModel(id: string): ConfiguredModel | null {
  return loadModelRegistry().models.find((model) => model.id === id) ?? null;
}

export type ConfiguredModelSummary = {
  id: string;
  label: string;
  provider: Provider | "committee";
  location: ModelSummaryLocation;
};

type ModelSummaryLocation = ConfiguredModel["location"] | "committee";

export function configuredModelSummaries(
  additionalCommittees: CommitteeModel[] = [],
): ConfiguredModelSummary[] {
  const registry = loadModelRegistry();
  const committees = [...registry.committees, ...additionalCommittees];
  return [
    ...registry.models.map((model) => ({
      id: model.id,
      label: model.label || model.id,
      provider: model.provider,
      location: model.location,
    })),
    ...committees.map((committee) => ({
      id: committee.id,
      label: committee.label || committee.id,
      provider: "committee" as const,
      location: "committee" as const,
    })),
  ];
}

export function apiKeyForConfiguredModel(
  model: ConfiguredModel,
  apiKeys?: UserApiKeys,
): string | null {
  if (model.apiKeyProvider && apiKeys?.disabledProviders?.includes(model.apiKeyProvider)) return null;
  if (model.apiKey?.trim()) return model.apiKey.trim();
  if (model.apiKeyProvider) {
    const userKey = apiKeys?.[model.apiKeyProvider];
    if (typeof userKey === "string" && userKey.trim()) return userKey.trim();
  }
  if (model.apiKeyEnv?.trim()) {
    return process.env[model.apiKeyEnv.trim()]?.trim() || null;
  }
  return null;
}

/**
 * Whose key a call for `provider` sends. The credential store lays saved
 * keys over the environment's, so `apiKeys[provider]` is often the
 * deployment's own key, and keySources says which (see UserApiKeys). An
 * empty entry means requiredKey, routerKey or the cloud credential helpers
 * fall back to the environment: the deployment's key too. A key without a
 * recorded origin (built outside the store) counts as the user's, the quiet
 * default: a refusal is then logged, never reported.
 */
export function keySourceFor(
  apiKeys: UserApiKeys | undefined,
  provider: ApiKeyName,
): ProviderKeySource {
  if (!apiKeys?.[provider]?.trim()) return "deployment";
  const origin = apiKeys.keySources?.[provider];
  if (origin === "env") return "deployment";
  return origin === "org" ? "org" : "user";
}

/**
 * Whose key a declared model sends, in apiKeyForConfiguredModel's order: a
 * key written into the declaration is the deployment's, then the user's own
 * key for apiKeyProvider, then the deployment's apiKeyEnv.
 */
export function configuredModelKeySource(
  configured: ConfiguredModel,
  apiKeys?: UserApiKeys,
): ProviderKeySource {
  if (configured.apiKey?.trim() || !configured.apiKeyProvider) return "deployment";
  return keySourceFor(apiKeys, configured.apiKeyProvider);
}

/** Whether the declaration names an authentication source that must resolve. */
export function configuredModelRequiresApiKey(model: ConfiguredModel): boolean {
  return Boolean(model.apiKey || model.apiKeyEnv || model.apiKeyProvider);
}

export type ConfiguredEndpointSummary = {
  id: string;
  label: string;
  location: ConfiguredModel["location"];
  available: boolean;
};

/** Public, secret-free catalog information for the requesting user. */
export function configuredEndpointSummaries(
  apiKeys?: UserApiKeys,
): ConfiguredEndpointSummary[] {
  return loadModelRegistry().models.map((model) => ({
    id: model.id,
    label: model.label || model.id,
    location: model.location,
    available:
      !configuredModelRequiresApiKey(model) ||
      apiKeyForConfiguredModel(model, apiKeys) !== null,
  }));
}

/**
 * Local endpoints are the ones that routinely emit tool calls as prose, so
 * they get the tolerant parsing path unless the config says otherwise.
 */
export function tolerateTextToolCalls(model: ConfiguredModel): boolean {
  return model.tolerateTextToolCalls ?? model.location === "local";
}

/**
 * Whether history sent to this model should carry each earlier assistant
 * turn's stored reasoning. Only configured models can opt in; see
 * `ConfiguredModel.replayReasoning`.
 */
export function replaysReasoning(id: string): boolean {
  return getConfiguredModel(id)?.replayReasoning === true;
}

// Only OpenAI-compatible endpoints are declarable. The hosted providers are
// covered by the static catalog in models.ts and by the router prefixes
// (openrouter/, vercel/, opencode-go/), so a configured entry for one of them
// would be a second, subtly different way to say the same thing.
const USER_API_KEY_PROVIDERS = new Set<ApiKeyName>([
  "claude",
  "gemini",
  "openai",
  "mistral",
  "openrouter",
  "vercel",
  "opencode-go",
]);

function optionalString(
  record: Record<string, unknown>,
  field: string,
): string | undefined | null {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) return null;
  return value.trim();
}

function validBaseUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}

function parseConfiguredModel(value: unknown): ConfiguredModel | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = optionalString(record, "id");
  const label = optionalString(record, "label");
  const apiModel = optionalString(record, "apiModel");
  const baseUrl = optionalString(record, "baseUrl");
  const apiKeyEnv = optionalString(record, "apiKeyEnv");
  const apiKey = optionalString(record, "apiKey");
  const apiKeyProvider = record.apiKeyProvider;
  const maxTokensField = record.maxTokensField;

  if (
    !id ||
    id.length > 200 ||
    /\s/.test(id) ||
    record.provider !== "openai-compatible" ||
    (record.location !== "cloud" && record.location !== "local") ||
    !baseUrl ||
    !validBaseUrl(baseUrl) ||
    label === null ||
    apiModel === null ||
    apiKeyEnv === null ||
    apiKey === null ||
    (apiKeyProvider !== undefined &&
      (typeof apiKeyProvider !== "string" ||
        !USER_API_KEY_PROVIDERS.has(apiKeyProvider as ApiKeyName))) ||
    (record.tolerateTextToolCalls !== undefined &&
      typeof record.tolerateTextToolCalls !== "boolean") ||
    (record.replayReasoning !== undefined &&
      typeof record.replayReasoning !== "boolean") ||
    (maxTokensField !== undefined &&
      maxTokensField !== "max_tokens" &&
      maxTokensField !== "max_completion_tokens")
  ) {
    return null;
  }

  return {
    id,
    provider: "openai-compatible",
    location: record.location,
    baseUrl: trimChars(baseUrl, "", "/", Infinity),
    ...(label ? { label } : {}),
    ...(apiModel ? { apiModel } : {}),
    ...(apiKeyEnv ? { apiKeyEnv } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(apiKeyProvider
      ? { apiKeyProvider: apiKeyProvider as ApiKeyName }
      : {}),
    ...(typeof record.tolerateTextToolCalls === "boolean"
      ? { tolerateTextToolCalls: record.tolerateTextToolCalls }
      : {}),
    ...(maxTokensField ? { maxTokensField } : {}),
    ...(record.replayReasoning === true ? { replayReasoning: true } : {}),
  };
}

function isCommitteeModel(value: unknown): value is CommitteeModel {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    record.id.trim().length > 0 &&
    typeof record.chair === "string" &&
    Array.isArray(record.members) &&
    record.members.every(
      (member) =>
        typeof member === "string" ||
        (!!member &&
          typeof member === "object" &&
          typeof (member as Record<string, unknown>).model === "string"),
    )
  );
}
