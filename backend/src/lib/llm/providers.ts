import {
  aiSdkFetch,
  completeAiSdkText,
  streamAiSdk,
  type AiSdkAdapterConfig,
} from "./aiSdk";
import {
  azureClientTarget,
  azureCredentials,
  azureFoundryCredentials,
  bedrockCredentials,
  bedrockServiceUrl,
  CUSTOM_ENDPOINT_URL_LABEL,
  customEndpointCredentials,
  vertexCredentials,
} from "./cloudProviders";
import { guardedFetch } from "../mcp/client";
import { deadlineMessage, runByteLimit } from "../streamRuns";
import { isBlockedDestinationError } from "../blockedDestination";
import { localModelToleranceMiddleware } from "./localModelMiddleware";
import { ProviderConfigurationError, providerFailureResponse, type ProviderKeySource } from "./providerErrors";
import {
  ACCOUNT_MODEL_LABELS,
  accountModelPrefix,
  azureDeploymentName,
  azureFoundryDeploymentName,
  bedrockModelId,
  customEndpointModelId,
  isAzureFoundryClaudeDeployment,
  isSafeAccountModel,
  normalizeReasoningLevelForModel,
  openCodeGoModelId,
  openRouterModelId,
  providerForModel,
  vercelModelId,
  vertexModelId,
  vertexModelProtocol,
  xaiModelId,
} from "./models";
import {
  apiKeyForConfiguredModel,
  configuredModelKeySource,
  getConfiguredModel,
  keySourceFor,
  tolerateTextToolCalls,
} from "./registry";
import type {
  CompletionUsage,
  ConfiguredModel,
  Provider,
  ReasoningLevel,
  StreamChatParams,
  StreamChatResult,
  UsageContext,
  UserApiKeys,
} from "./types";
import { REASONING_LEVELS } from "./types";
import { recordModelUsage } from "./usageRecorder";
import { withSseKeepAlive } from "./streamLiveness";
import { vertexAuthClient } from "./vertexAuth";
import { UserFacingError } from "../userFacingError";
import { randomBytes } from "node:crypto";
import { trimChars } from "../modelJsonFence";
import { providerDataRetentionAllowed, sourceCommit } from "../runtimeConfig";

/** A base URL from the environment without the slashes at its end; undefined when unset. */
const trimmedBaseUrl = (value: string | undefined) => (value === undefined ? undefined : trimChars(value.trim(), "", "/", Infinity));

const OPENROUTER_BASE_URL =
  trimmedBaseUrl(process.env.OPENROUTER_BASE_URL) ||
  "https://openrouter.ai/api/v1";

const OPENCODE_GO_BASE_URL =
  trimmedBaseUrl(process.env.OPENCODE_GO_BASE_URL) ||
  "https://opencode.ai/zen/go/v1";
const VERCEL_GATEWAY_BASE_URL =
  trimmedBaseUrl(process.env.VERCEL_AI_GATEWAY_BASE_URL);

type CompleteProviderParams = {
  model: string;
  systemPrompt?: string;
  user: string;
  maxTokens?: number;
  abortSignal?: AbortSignal;
  apiKeys?: UserApiKeys;
  /** Called once with the provider's usage after the call answered (Donna triage T1). */
  onUsage?: (usage: CompletionUsage) => void;
  /** Pictures the question is about (a client's image the firm's model reads, docs/media.md). */
  images?: { data: Uint8Array; mediaType: string }[];
  /**
   * Chat the call belongs to (a turn, its title or an auxiliary call of it).
   * OpenCode Go takes it as the stable `x-opencode-session` of the conversation
   * (https://opencode.ai/docs/console/go/). A call with no conversation leaves
   * it unset and gets a fresh `oneshot-<16 hex>` id per call, never a shared one
   * (the rule of the Hermes client).
   */
  conversationId?: string | null;
  /** Records the call's tokens against this person and workspace. */
  usage?: UsageContext | null;
};

type RouterProvider = Extract<
  Provider,
  "openrouter" | "vercel" | "opencode-go"
>;

/**
 * Output ceiling sent to every router. Without one, OpenRouter reserves the
 * model's maximum (e.g. 65,536) against the user's balance and answers 402
 * when it cannot afford that. Only a limit: unused tokens cost nothing.
 */
const ROUTER_DEFAULT_MAX_OUTPUT_TOKENS = 32_000;

const ROUTER_LABELS: Record<RouterProvider, string> = {
  openrouter: "OpenRouter",
  vercel: "Vercel AI Gateway",
  "opencode-go": "OpenCode Go",
};

const ROUTER_KEY_ENV_HINTS: Record<RouterProvider, string> = {
  openrouter: "OPENROUTER_API_KEY",
  vercel: "AI_GATEWAY_API_KEY",
  "opencode-go": "OPENCODE_API_KEY",
};

/**
 * Per-request settings asking a provider not to keep, or train on, what LiTT
 * sends it: prompts and document text. Only providers whose API has such a
 * request field are listed; for the others retention is set by the account's
 * terms, not by the request. LLM_PROVIDER_DATA_RETENTION=allow sends none of
 * these. They change neither the route, the model nor the key.
 *
 * - OpenAI, Azure OpenAI and xAI Responses APIs store every response unless
 *   told not to. With store=false the SDKs ask for reasoning encrypted and
 *   hand it back inline on the next tool step instead of by stored id.
 * - OpenRouter routes only to upstreams that do not collect user data; a
 *   model with no such upstream becomes unavailable.
 */
const NO_RETENTION_OPTIONS: Partial<
  Record<Provider, AiSdkAdapterConfig["requestProviderOptions"]>
> = {
  openai: { openai: { store: false } },
  azure: { azure: { store: false } },
  xai: { xai: { store: false } },
  openrouter: { openrouter: { provider: { data_collection: "deny" } } },
};

function noRetentionOptions(
  provider: Provider,
): AiSdkAdapterConfig["requestProviderOptions"] {
  return providerDataRetentionAllowed()
    ? undefined
    : NO_RETENTION_OPTIONS[provider];
}

// Env aliases a provider also answers to. CLAUDE_API_KEY is accepted by
// envApiKey("claude") in lib/providerCredentials/store.ts, which decides
// whether Settings reports the key as configured — without the same alias here
// a deployment that only sets CLAUDE_API_KEY showed a green key and then
// failed every request with "not configured".
const ENVIRONMENT_KEY_ALIASES: Record<string, string[]> = {
  ANTHROPIC_API_KEY: ["CLAUDE_API_KEY"],
};

/**
 * A provider with no key: neither the user's own nor the deployment's. The
 * user is told where THEY can fix it; the environment variables that would
 * fix it are the operator's configuration, so they go to the server log,
 * never into a message every user of a hosted deployment can read.
 */
function keyNotConfigured(label: string, operatorHint: string): UserFacingError {
  console.warn(`[llm] ${label} API key is not configured. ${operatorHint}`);
  return new ProviderConfigurationError(
    `The ${label} API key is not configured. Add your own key in Settings → Bring Your Own Keys or contact your administrator.`,
  );
}

function requiredKey(
  label: string,
  environmentVariable: string,
  override?: string | null,
): string {
  const key =
    override?.trim() ||
    process.env[environmentVariable]?.trim() ||
    (ENVIRONMENT_KEY_ALIASES[environmentVariable] ?? [])
      .map((alias) => process.env[alias]?.trim())
      .find((value) => !!value) ||
    "";
  if (!key) {
    throw keyNotConfigured(label, `Set ${environmentVariable}.`);
  }
  return key;
}

function routerEnvironmentKey(provider: RouterProvider): string | undefined {
  if (provider === "vercel") {
    return (
      process.env.AI_GATEWAY_API_KEY?.trim() ||
      process.env.VERCEL_AI_GATEWAY_API_KEY?.trim()
    );
  }
  if (provider === "opencode-go") return process.env.OPENCODE_API_KEY?.trim();
  return process.env.OPENROUTER_API_KEY?.trim();
}

function routerUserKey(
  provider: RouterProvider,
  apiKeys?: UserApiKeys,
): string | null | undefined {
  if (provider === "vercel") return apiKeys?.vercel;
  if (provider === "opencode-go") return apiKeys?.["opencode-go"];
  return apiKeys?.openrouter;
}

function routerKey(provider: RouterProvider, apiKeys?: UserApiKeys): string {
  const key =
    routerUserKey(provider, apiKeys)?.trim() || routerEnvironmentKey(provider);
  if (!key) {
    throw keyNotConfigured(ROUTER_LABELS[provider], `Set ${ROUTER_KEY_ENV_HINTS[provider]}.`);
  }
  return key;
}

async function createAnthropicAdapter(args: {
  provider: Extract<Provider, "claude" | "azure-foundry">;
  label: string;
  model: string;
  apiKey: string;
  keySource: ProviderKeySource;
  baseURL?: string;
  supportsReasoning: boolean;
}): Promise<AiSdkAdapterConfig> {
  const { createAnthropic } = await import("@ai-sdk/anthropic");
  const anthropic = createAnthropic({
    apiKey: args.apiKey,
    baseURL: args.baseURL,
    name: `${args.provider}.messages`,
    // `event: ping` frames, which the SDK drops, keep the stream watchdog alive.
    fetch: withSseKeepAlive(aiSdkFetch),
  });
  return {
    provider: args.provider,
    label: args.label,
    model: anthropic(args.model),
    modelId: args.model,
    anthropicCachePoint: true,
    keySource: args.keySource,
    supportsReasoning: args.supportsReasoning,
    // Only Anthropic itself runs the search; compatible gateways do not.
    ...(args.provider === "claude"
      ? {
          webSearchTool: ({ maxUses }: { maxUses: number }) =>
            anthropic.tools.webSearch_20250305({ maxUses }),
        }
      : {}),
  };
}

async function createRouterAdapter(
  provider: RouterProvider,
  model: string,
  apiKeys?: UserApiKeys,
  conversationId?: string | null,
): Promise<AiSdkAdapterConfig> {
  const key = routerKey(provider, apiKeys);
  const keySource = keySourceFor(apiKeys, provider);

  if (provider === "openrouter") {
    const { createOpenRouter } = await import("@openrouter/ai-sdk-provider");
    const openrouter = createOpenRouter({
      apiKey: key,
      baseURL: OPENROUTER_BASE_URL,
      compatibility: "strict",
      appName: "LiTT",
      appUrl: process.env.FRONTEND_URL,
      // `: OPENROUTER PROCESSING` comments keep the stream watchdog alive.
      fetch: withSseKeepAlive(aiSdkFetch),
    });
    return {
      provider,
      label: ROUTER_LABELS[provider],
      model: openrouter.chat(openRouterModelId(model)),
      modelId: model,
      defaultMaxOutputTokens: () => ROUTER_DEFAULT_MAX_OUTPUT_TOKENS,
      alwaysReasoningHeadroom: true,
      keySource,
    };
  }

  if (provider === "vercel") {
    const { createGateway } = await import("ai");
    const gateway = createGateway({
      apiKey: key,
      ...(VERCEL_GATEWAY_BASE_URL ? { baseURL: VERCEL_GATEWAY_BASE_URL } : {}),
      fetch: aiSdkFetch,
    });
    return {
      provider,
      label: ROUTER_LABELS[provider],
      model: gateway.chat(vercelModelId(model)),
      modelId: model,
      defaultMaxOutputTokens: () => ROUTER_DEFAULT_MAX_OUTPUT_TOKENS,
      alwaysReasoningHeadroom: true,
      keySource,
    };
  }

  const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
  const openCodeGo = createOpenAICompatible({
    name: "opencodeGo",
    apiKey: key,
    baseURL: OPENCODE_GO_BASE_URL,
    // OpenCode Go rejects any request without a session id (MissingSessionID).
    // Set on the outgoing request because the AI SDK replaces a provider-level
    // User-Agent with its own on every call.
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("x-opencode-session", conversationId || `oneshot-${randomBytes(8).toString("hex")}`);
      headers.set(
        "user-agent",
        [`litt/${sourceCommit()?.slice(0, 7) ?? "dev"}`, headers.get("user-agent")]
          .filter(Boolean)
          .join(" "),
      );
      return aiSdkFetch(input, { ...init, headers });
    },
  });
  return {
    provider,
    label: ROUTER_LABELS[provider],
    model: openCodeGo(openCodeGoModelId(model)),
    modelId: model,
    keySource,
    supportsReasoning: false,
    defaultMaxOutputTokens: () => ROUTER_DEFAULT_MAX_OUTPUT_TOKENS,
    alwaysReasoningHeadroom: true,
  };
}

/**
 * Bedrock's prompt caching takes an explicit cache point, which most Bedrock
 * models reject, so it is only sent to Claude. Claude ids appear bare
 * ("anthropic.claude-…"), behind a cross-region profile prefix
 * ("us.anthropic.claude-…") or inside an inference-profile ARN.
 */
export function bedrockModelSupportsCachePoint(modelId: string): boolean {
  return /(?:^|[./])anthropic\.claude-/.test(modelId);
}

async function createBedrockAdapter(
  model: string,
  apiKeys?: UserApiKeys,
): Promise<AiSdkAdapterConfig> {
  const credentials = bedrockCredentials(apiKeys);
  if (!credentials) {
    throw keyNotConfigured(
      "Amazon Bedrock",
      "Set AWS_BEARER_TOKEN_BEDROCK and BEDROCK_AWS_REGION, or the user adds a key and region.",
    );
  }
  const { createAmazonBedrock } = await import("@ai-sdk/amazon-bedrock");
  // An explicit apiKey makes the SDK use bearer auth and never fall back to
  // ambient AWS credentials (which a deployment may hold for S3 storage).
  const bedrock = createAmazonBedrock({
    apiKey: credentials.apiKey,
    region: credentials.region,
    // Explicit, or the SDK prefers AWS_ENDPOINT_URL_BEDROCK_RUNTIME /
    // AWS_ENDPOINT_URL from the environment and sends the key there.
    baseURL: bedrockServiceUrl("bedrock-runtime", credentials.region),
    fetch: aiSdkFetch,
  });
  const upstreamId = bedrockModelId(model);
  const isClaude = bedrockModelSupportsCachePoint(upstreamId);
  return {
    provider: "bedrock",
    label: "Amazon Bedrock",
    model: bedrock(upstreamId),
    modelId: model,
    keySource: keySourceFor(apiKeys, "bedrock"),
    bedrockCachePoint: isClaude,
    ...(isClaude
      ? { defaultMaxOutputTokens: await bedrockClaudeMaxOutputTokens(upstreamId) }
      : {}),
  };
}

/**
 * The output ceiling @ai-sdk/anthropic gives the same Claude model when it is
 * called directly (or on Vertex or Foundry): the model's own maximum, read
 * from the capability table both SDKs share (@ai-sdk/amazon-bedrock imports
 * it from @ai-sdk/anthropic/internal too). Without it Bedrock applies its own
 * small server default, which thinking also has to fit in.
 *
 * Budget-thinking models (older Claude, e.g. Haiku 4.5) are the exception
 * when reasoning is on: the Bedrock SDK adds the thinking budget ON TOP of
 * maxTokens, so sending the full cap would ask for more than the model
 * allows. Those keep the SDK's own budget + 4,096.
 */
export async function bedrockClaudeMaxOutputTokens(
  upstreamId: string,
): Promise<NonNullable<AiSdkAdapterConfig["defaultMaxOutputTokens"]>> {
  const { getModelCapabilities } = await import("@ai-sdk/anthropic/internal");
  const { maxOutputTokens, supportsAdaptiveThinking } =
    getModelCapabilities(upstreamId);
  return (reasoning) =>
    supportsAdaptiveThinking || !reasoning || reasoning === "none"
      ? maxOutputTokens
      : undefined;
}

async function createAzureAdapter(
  model: string,
  apiKeys?: UserApiKeys,
): Promise<AiSdkAdapterConfig> {
  const credentials = azureCredentials(apiKeys);
  if (!credentials) {
    throw keyNotConfigured(
      "Azure OpenAI",
      "Set AZURE_API_KEY and AZURE_OPENAI_ENDPOINT, or the user adds a key and endpoint.",
    );
  }
  const { createAzure } = await import("@ai-sdk/azure");
  const azure = createAzure({
    apiKey: credentials.apiKey,
    ...azureClientTarget(credentials.endpoint),
    fetch: aiSdkFetch,
  });
  return {
    provider: "azure",
    label: "Azure OpenAI",
    // The deployment name doubles as the model id the SDK uses to infer
    // reasoning support, so deployments named after their model ("gpt-6.1-sol")
    // get reasoning controls and arbitrary names run without them.
    model: azure.responses(azureDeploymentName(model)),
    modelId: model,
    keySource: keySourceFor(apiKeys, "azure"),
  };
}

async function createAzureFoundryAdapter(
  model: string,
  apiKeys?: UserApiKeys,
): Promise<AiSdkAdapterConfig> {
  const credentials = azureFoundryCredentials(apiKeys);
  if (!credentials) {
    throw keyNotConfigured(
      "Azure AI Foundry",
      "Set AZURE_FOUNDRY_API_KEY and AZURE_FOUNDRY_ENDPOINT, or the user adds a key and endpoint.",
    );
  }
  const deployment = azureFoundryDeploymentName(model);
  const keySource = keySourceFor(apiKeys, "azure-foundry");
  if (isAzureFoundryClaudeDeployment(model)) {
    return createAnthropicAdapter({
      provider: "azure-foundry",
      label: "Azure AI Foundry",
      model: deployment,
      apiKey: credentials.apiKey,
      keySource,
      baseURL: `${credentials.endpoint}/anthropic/v1`,
      supportsReasoning: true,
    });
  }
  const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
  const foundry = createOpenAICompatible({
    name: "azureFoundry",
    apiKey: credentials.apiKey,
    // The v1 endpoint takes the key as a bearer token or as Azure's own
    // header; sending both covers resources that only accept one.
    headers: { "api-key": credentials.apiKey },
    baseURL: `${credentials.endpoint}/openai/v1`,
    fetch: aiSdkFetch,
  });
  return {
    provider: "azure-foundry",
    label: "Azure AI Foundry",
    model: foundry(deployment),
    modelId: model,
    keySource,
    supportsReasoning: false,
  };
}

async function createVertexAdapter(
  model: string,
  apiKeys?: UserApiKeys,
): Promise<AiSdkAdapterConfig> {
  const credentials = vertexCredentials(apiKeys);
  if (!credentials) {
    throw new Error(
      "Google Vertex AI credentials are not configured. Set GOOGLE_VERTEX_CREDENTIALS_JSON and GOOGLE_VERTEX_LOCATION or add a user Vertex AI service-account key and location.",
    );
  }
  // A ready-made auth client keeps google-auth-library from ever looking for
  // ambient credentials (a deployment may hold its own for storage).
  const settings = {
    project: credentials.project,
    location: credentials.location,
    googleAuthOptions: { authClient: await vertexAuthClient(credentials) },
    fetch: aiSdkFetch,
  };
  const upstreamId = vertexModelId(model);
  const base = {
    provider: "vertex" as const,
    label: "Google Vertex AI",
    modelId: model,
    keySource: keySourceFor(apiKeys, "vertex"),
  };
  const protocol = vertexModelProtocol(model);
  if (protocol === "anthropic") {
    const { createVertexAnthropic } = await import(
      "@ai-sdk/google-vertex/anthropic"
    );
    return {
      ...base,
      model: createVertexAnthropic({
        ...settings,
        // Same `event: ping` keep-alive as the direct Anthropic adapter.
        fetch: withSseKeepAlive(aiSdkFetch),
      })(upstreamId),
    };
  }
  if (protocol === "maas") {
    const { createVertexMaas } = await import("@ai-sdk/google-vertex/maas");
    return {
      ...base,
      model: createVertexMaas(settings)(upstreamId),
      supportsReasoning: false,
    };
  }
  const { createVertex } = await import("@ai-sdk/google-vertex");
  // An explicit empty apiKey stops the SDK from switching to express mode on
  // a GOOGLE_VERTEX_API_KEY in the environment, which would bypass the
  // service account chosen above.
  const vertex = createVertex({ ...settings, apiKey: "" });
  return { ...base, model: vertex(upstreamId) };
}

/**
 * Most decoded bytes read from a user-supplied endpoint's non-streaming and
 * error answers, and the longest single event line of a streamed one.
 * Chat completions are kilobytes; this is far above the largest and far below
 * the process's memory.
 */
const MAX_CUSTOM_ENDPOINT_RESPONSE_BYTES = 8 * 1024 * 1024;

/**
 * A streamed answer's total wire bytes may be this many times the run's
 * output ceiling. The ceiling counts what the model library reports for one
 * call, text only; the wire carries more than that, since each chunk has its
 * own JSON framing and escaping can double the text (non-ASCII written as
 * \uXXXX), and streamed tool arguments reach the wire inside such chunks too.
 * The factor is a margin over that overhead, not a derived bound: what keeps
 * a legitimate single request below it is the model's own output-token limit,
 * which ends an answer long before this many bytes of chunks. It exists to
 * stop a body that never delivers an answer, not to size one.
 */
const CUSTOM_ENDPOINT_STREAM_CEILING_FACTOR = 3;

/** Longest a non-streaming call to a user-supplied endpoint may take, answer included. */
const CUSTOM_ENDPOINT_REQUEST_TIMEOUT_MS = 120_000;

/** Whether the request itself asked for a streamed answer (never what the server answers with). */
function asksForStream(init?: RequestInit): boolean {
  if (typeof init?.body !== "string") return false;
  try {
    return (JSON.parse(init.body) as { stream?: unknown } | null)?.stream === true;
  } catch {
    return false;
  }
}

/**
 * Egress for a user-supplied base URL: https only, never a private or
 * metadata address, pinned to the address that was validated. Every byte
 * read is counted, whatever the server says about its answer.
 */
async function customEndpointFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const streaming = asksForStream(init);
  try {
    return await aiSdkFetch(
      input,
      streaming
        ? init
        : {
            ...init,
            signal: init?.signal
              ? AbortSignal.any([init.signal, AbortSignal.timeout(CUSTOM_ENDPOINT_REQUEST_TIMEOUT_MS)])
              : AbortSignal.timeout(CUSTOM_ENDPOINT_REQUEST_TIMEOUT_MS),
          },
      (url, options) =>
        guardedFetch(url, options, {
          label: CUSTOM_ENDPOINT_URL_LABEL,
          // The streamed ceiling is for a stream that is being delivered; an
          // error answer is an ordinary body whatever the request asked for.
          maxResponseBytes: (response) =>
            streaming && response.ok
              ? CUSTOM_ENDPOINT_STREAM_CEILING_FACTOR * runByteLimit()
              : MAX_CUSTOM_ENDPOINT_RESPONSE_BYTES,
          ...(streaming ? { maxLineBytes: MAX_CUSTOM_ENDPOINT_RESPONSE_BYTES } : {}),
          tooLargeError: () => new UserFacingError(deadlineMessage("output_limit")),
        }),
    );
  } catch (error) {
    // The base URL passed the save-time checks but now resolves to a
    // private or metadata address. That is the user's configuration to fix,
    // so say so instead of surfacing an internal error (or retrying it as a
    // network failure).
    if (isBlockedDestinationError(error)) {
      throw new UserFacingError(CUSTOM_ENDPOINT_BLOCKED_MESSAGE, {
        cause: error,
      });
    }
    throw error;
  }
}

const CUSTOM_ENDPOINT_BLOCKED_MESSAGE =
  "Your OpenAI-compatible endpoint's base URL does not resolve to a public address. Update it in Model Providers or select another model.";

async function createCustomEndpointAdapter(
  model: string,
  apiKeys?: UserApiKeys,
): Promise<AiSdkAdapterConfig> {
  const credentials = customEndpointCredentials(apiKeys);
  if (!credentials) {
    throw new ProviderConfigurationError(
      "OpenAI-compatible endpoint is not configured. Add an API key and base URL in Settings → Bring Your Own Keys.",
    );
  }
  const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
  const client = createOpenAICompatible({
    name: "custom",
    apiKey: credentials.apiKey,
    baseURL: credentials.baseUrl,
    fetch: customEndpointFetch,
  });
  return {
    provider: "custom",
    label: "OpenAI-compatible endpoint",
    model: client(customEndpointModelId(model)),
    modelId: model,
    // Custom endpoints may belong to the user or their organization.
    keySource: keySourceFor(apiKeys, "custom"),
    supportsReasoning: false,
  };
}

function configuredModelOrThrow(id: string): ConfiguredModel {
  const configured = getConfiguredModel(id);
  if (!configured) {
    throw new Error(
      `Model ${id} is not declared in MIKE_MODEL_CONFIG_JSON.`,
    );
  }
  if (!configured.baseUrl?.trim()) {
    throw new Error(`Configured model ${id} is missing a baseUrl.`);
  }
  return configured;
}

async function createConfiguredAdapter(
  id: string,
  apiKeys?: UserApiKeys,
): Promise<AiSdkAdapterConfig> {
  const configured = configuredModelOrThrow(id);
  if (configured.apiKeyProvider && apiKeys?.disabledProviders?.includes(configured.apiKeyProvider)) {
    throw new ProviderConfigurationError("This model provider is turned off. Turn it on in Settings → Bring Your Own Keys or select another model.");
  }
  const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
  const apiKey = apiKeyForConfiguredModel(configured, apiKeys);
  const client = createOpenAICompatible({
    name: configured.id,
    baseURL: configured.baseUrl,
    // Omit Authorization entirely for endpoints declared without auth.
    ...(apiKey ? { apiKey } : {}),
    ...(configured.maxTokensField === "max_completion_tokens"
      ? {
          transformRequestBody: (body: Record<string, unknown>) => {
            const { max_tokens: maxTokens, ...rest } = body;
            return maxTokens === undefined
              ? rest
              : { ...rest, max_completion_tokens: maxTokens };
          },
        }
      : {}),
    fetch: aiSdkFetch,
  });
  const base = client(configured.apiModel ?? configured.id);
  const { wrapLanguageModel } = await import("ai");
  return {
    provider: "openai-compatible",
    label: configured.label || configured.id,
    model: tolerateTextToolCalls(configured)
      ? wrapLanguageModel({
          model: base,
          middleware: localModelToleranceMiddleware(),
        })
      : base,
    modelId: configured.id,
    keySource: configuredModelKeySource(configured, apiKeys),
    supportsReasoning: false,
    replayReasoning: configured.replayReasoning === true,
  };
}

function ollamaBaseUrl(): string {
  return (
    process.env.OLLAMA_BASE_URL?.trim() || "http://localhost:11434/v1"
  ).replace(/\/$/, "");
}

function ollamaModelName(model: string): string {
  const tag = model.replace(/^ollama\/?/, "");
  return tag || process.env.OLLAMA_MODEL?.trim() || "qwen3.6";
}

export function ollamaAuthHeaders(): Record<string, string> {
  const key = process.env.OLLAMA_API_KEY?.trim();
  return key ? { Authorization: `Bearer ${key}` } : {};
}

async function createProviderAdapter(
  model: string,
  apiKeys?: UserApiKeys,
  conversationId?: string | null,
): Promise<AiSdkAdapterConfig> {
  const adapter = await buildProviderAdapter(model, apiKeys, conversationId);
  const requestProviderOptions = noRetentionOptions(adapter.provider);
  return requestProviderOptions ? { ...adapter, requestProviderOptions } : adapter;
}

async function buildProviderAdapter(
  model: string,
  apiKeys?: UserApiKeys,
  conversationId?: string | null,
): Promise<AiSdkAdapterConfig> {
  const provider = providerForModel(model);
  if (apiKeys?.disabledProviders?.includes(provider)) {
    throw new ProviderConfigurationError("This model provider is turned off. Turn it on in Settings → Bring Your Own Keys or select another model.");
  }

  // Last line of defence behind resolveModel and the save-time check: some
  // SDKs (Vertex) put the model id into the request URL unencoded, so a
  // malformed id must never reach an adapter, whatever path it came from.
  const accountPrefix = accountModelPrefix(model);
  if (accountPrefix === provider && !isSafeAccountModel(model)) {
    throw new ProviderConfigurationError(
      `This is not a valid ${ACCOUNT_MODEL_LABELS[accountPrefix]} model id. Choose a model saved in Model Providers.`,
    );
  }

  if (provider === "claude") {
    return createAnthropicAdapter({
      provider,
      label: "Claude",
      model,
      apiKey: requiredKey("Anthropic", "ANTHROPIC_API_KEY", apiKeys?.claude),
      keySource: keySourceFor(apiKeys, "claude"),
      supportsReasoning: true,
    });
  }

  if (provider === "gemini") {
    const { createGoogleGenerativeAI } = await import("@ai-sdk/google");
    const google = createGoogleGenerativeAI({
      apiKey: requiredKey("Gemini", "GEMINI_API_KEY", apiKeys?.gemini),
      fetch: aiSdkFetch,
    });
    return {
      provider,
      label: "Gemini",
      model: google(model),
      modelId: model,
      keySource: keySourceFor(apiKeys, "gemini"),
    };
  }

  if (provider === "openai") {
    const { createOpenAI } = await import("@ai-sdk/openai");
    const openai = createOpenAI({
      apiKey: requiredKey("OpenAI", "OPENAI_API_KEY", apiKeys?.openai),
      fetch: aiSdkFetch,
    });
    return {
      provider,
      label: "OpenAI",
      model: openai.responses(model),
      modelId: model,
      keySource: keySourceFor(apiKeys, "openai"),
      webSearchTool: () => openai.tools.webSearch({}),
    };
  }

  if (provider === "mistral") {
    const { createMistral } = await import("@ai-sdk/mistral");
    const mistral = createMistral({
      apiKey: requiredKey("Mistral", "MISTRAL_API_KEY", apiKeys?.mistral),
      fetch: aiSdkFetch,
    });
    return {
      provider,
      label: "Mistral",
      model: mistral(model),
      modelId: model,
      keySource: keySourceFor(apiKeys, "mistral"),
    };
  }

  if (
    provider === "openrouter" ||
    provider === "vercel" ||
    provider === "opencode-go"
  ) {
    return createRouterAdapter(provider, model, apiKeys, conversationId);
  }

  if (provider === "bedrock") return createBedrockAdapter(model, apiKeys);
  if (provider === "azure") return createAzureAdapter(model, apiKeys);
  if (provider === "azure-foundry") {
    return createAzureFoundryAdapter(model, apiKeys);
  }
  if (provider === "vertex") return createVertexAdapter(model, apiKeys);
  if (provider === "custom") return createCustomEndpointAdapter(model, apiKeys);

  if (provider === "xai") {
    const { createXai } = await import("@ai-sdk/xai");
    const xai = createXai({
      apiKey: requiredKey("xAI", "XAI_API_KEY", apiKeys?.xai),
      fetch: aiSdkFetch,
    });
    return {
      provider,
      label: "xAI",
      model: xai(xaiModelId(model)),
      modelId: model,
      keySource: keySourceFor(apiKeys, "xai"),
    };
  }

  if (provider === "openai-compatible") {
    return createConfiguredAdapter(model, apiKeys);
  }

  const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
  const ollama = createOpenAICompatible({
    name: "ollama",
    baseURL: ollamaBaseUrl(),
    headers: ollamaAuthHeaders(),
    fetch: aiSdkFetch,
  });
  return {
    provider,
    label: "Ollama",
    model: ollama(ollamaModelName(model)),
    modelId: model,
    // OLLAMA_API_KEY, when set, is the deployment's.
    keySource: "deployment",
    supportsReasoning: false,
  };
}

export async function streamWithProvider(
  params: StreamChatParams,
): Promise<StreamChatResult> {
  const normalizedParams = {
    ...params,
    reasoning: normalizeReasoningLevelForModel(
      params.model,
      params.reasoning ?? "none",
    ),
  };
  let streamed = false;
  const marking =
    <A extends unknown[]>(callback?: (...args: A) => void) =>
    (...args: A) => {
      streamed = true;
      callback?.(...args);
    };
  const callbacks = params.callbacks;
  // Every request the layer makes reports its tokens through onUsage, retries
  // included: each is recorded as one request.
  const context = params.usage;
  const recorded: StreamChatParams = context
    ? {
        ...normalizedParams,
        callbacks: {
          ...callbacks,
          onUsage: (usage, finishReason) => {
            recordModelUsage({ context, model: params.model, apiKeys: params.apiKeys, usage });
            callbacks?.onUsage?.(usage, finishReason);
          },
        },
      }
    : normalizedParams;
  const tracked: StreamChatParams = {
    ...recorded,
    callbacks: recorded.callbacks && {
      ...recorded.callbacks,
      onContentDelta: marking(recorded.callbacks.onContentDelta),
      onReasoningDelta: marking(recorded.callbacks.onReasoningDelta),
      onToolInputStart: marking(recorded.callbacks.onToolInputStart),
      onToolCallStart: marking(recorded.callbacks.onToolCallStart),
      onWebSearch: marking(recorded.callbacks.onWebSearch),
    },
  };
  try {
    return await streamAiSdk(
      tracked,
      await createProviderAdapter(
          params.model,
          params.apiKeys,
          params.conversationId,
        ),
    );
  } catch (error) {
    const retryReasoning = fallbackReasoningLevelFromProviderError(
      error,
      normalizedParams.reasoning,
    );
    if (retryReasoning) {
      return streamAiSdk(
        { ...recorded, reasoning: retryReasoning },
        await createProviderAdapter(
          params.model,
          params.apiKeys,
          params.conversationId,
        ),
      );
    }
    if (shouldRetryWithoutWebSearch(error, params, streamed)) {
      params.callbacks?.onWebSearch?.({ kind: "unavailable" });
      return streamAiSdk(
        {
          ...recorded,
          systemPrompt: `${normalizedParams.systemPrompt}\n\nWeb search is unavailable for this answer.`,
          providerWebSearch: null,
        },
        await createProviderAdapter(
          params.model,
          params.apiKeys,
          params.conversationId,
        ),
      );
    }
    if (
      providerForModel(params.model) === "ollama" &&
      params.tools?.length &&
      !params.requireTools &&
      /does not support tools/i.test(
        error instanceof Error ? error.message : String(error),
      )
    ) {
      return streamAiSdk(
        { ...recorded, tools: undefined, runTools: undefined },
        await createProviderAdapter(
          params.model,
          params.apiKeys,
          params.conversationId,
        ),
      );
    }
    throw error;
  }
}

/**
 * The provider refused the request itself because of its web search tool:
 * the model does not support it, or the account has not turned it on. Once
 * output has streamed, a retry would show it twice.
 */
function shouldRetryWithoutWebSearch(
  error: unknown,
  params: StreamChatParams,
  streamed: boolean,
): boolean {
  return !!params.providerWebSearch && !streamed && isWebSearchRejection(error);
}

function isWebSearchRejection(error: unknown): boolean {
  const response = providerFailureResponse(error);
  return (
    response !== null &&
    response.status >= 400 &&
    response.status < 500 &&
    /web[_ ]?search/i.test(response.body)
  );
}

/**
 * Provider model capabilities can change ahead of the SDK's shared types.
 * Retry request-validation failures at the nearest level advertised by the
 * provider, before any stream content has been emitted.
 */
export function fallbackReasoningLevelFromProviderError(
  error: unknown,
  requested: ReasoningLevel | undefined,
): ReasoningLevel | undefined {
  if (!requested) return undefined;
  const message = error instanceof Error ? error.message : String(error);
  const marker = "supported values are:";
  const markerIndex = message.toLocaleLowerCase().indexOf(marker);
  if (markerIndex < 0) return undefined;
  const supportedText = message.slice(markerIndex + marker.length).trimStart();
  if (!supportedText) return undefined;

  const supported = [...supportedText.matchAll(/'([^']+)'/g)]
    .map((match) => match[1])
    .filter(
      (level): level is ReasoningLevel =>
        !!level && (REASONING_LEVELS as readonly string[]).includes(level),
    );
  if (!supported.length || supported.includes(requested)) return undefined;

  const requestedIndex = REASONING_LEVELS.indexOf(requested);
  return supported.reduce((nearest, candidate) => {
    const nearestDistance = Math.abs(
      REASONING_LEVELS.indexOf(nearest) - requestedIndex,
    );
    const candidateDistance = Math.abs(
      REASONING_LEVELS.indexOf(candidate) - requestedIndex,
    );
    return candidateDistance <= nearestDistance ? candidate : nearest;
  });
}

export async function completeWithProvider(
  params: CompleteProviderParams,
): Promise<string> {
  const context = params.usage;
  const onUsage = context
    ? (usage: CompletionUsage) => {
        recordModelUsage({
          context,
          model: params.model,
          apiKeys: params.apiKeys,
          usage: {
            inputTokens: usage.inputTokens ?? 0,
            outputTokens: usage.outputTokens ?? 0,
            ...(usage.cacheReadTokens !== undefined && { cacheReadTokens: usage.cacheReadTokens }),
            ...(usage.cacheWriteTokens !== undefined && { cacheWriteTokens: usage.cacheWriteTokens }),
          },
        });
        params.onUsage?.(usage);
      }
    : params.onUsage;
  return completeAiSdkText(
    onUsage ? { ...params, onUsage } : params,
    await createProviderAdapter(
          params.model,
          params.apiKeys,
          params.conversationId,
        ),
  );
}

export type TranscriptionProvider = "openai" | "mistral" | "groq";

/** The transcription model each provider offers (docs/media.md); the AI SDK builds the request. */
export const TRANSCRIPTION_MODELS: Record<TranscriptionProvider, string> = {
  openai: "gpt-4o-transcribe",
  mistral: "voxtral-mini-transcribe-3-0",
  groq: "whisper-large-v3",
};
const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** The AI SDK's transcription model for a provider and the firm's key (a test passes its own `fetch`). */
export async function createTranscriptionModel(provider: TranscriptionProvider, apiKey: string, options: { fetch?: typeof fetch } = {}) {
  const send = options.fetch ?? aiSdkFetch;
  const model = TRANSCRIPTION_MODELS[provider];
  if (provider === "mistral") {
    const { createMistral } = await import("@ai-sdk/mistral");
    return createMistral({ apiKey, fetch: send }).transcription(model);
  }
  const { createOpenAI } = await import("@ai-sdk/openai");
  // Groq speaks OpenAI's transcription API at its own address.
  return createOpenAI({ apiKey, fetch: send, ...(provider === "groq" ? { baseURL: GROQ_BASE_URL } : {}) }).transcription(model);
}
