import { installProviderWarningLogger } from "./warnings";
import { normalizeReasoningLevelForModel } from "./models";
import type { LanguageModel, LanguageModelMiddleware, ToolSet } from "ai" with {
  "resolution-mode": "import",
};
import type * as AiSdk from "ai" with { "resolution-mode": "import" };
import type {
  CompletionUsage,
  LlmMessage,
  NormalizedToolCall,
  NormalizedToolResult,
  OpenAIToolSchema,
  Provider,
  ProviderWebSearchEvent,
  StreamChatParams,
  StreamChatResult,
  TokenUsage,
} from "./types";
import type { WebSource } from "@mike/contracts";
import { providerDeadlines } from "./providerDeadlines";
import {
  loadToolInputChecker,
  type ToolInputChecker,
} from "./toolInputValidation";
import {
  asProviderStallError,
  isDeterministicProviderQuota,
  streamErrorMessage,
  toProviderStreamError,
  withKeySource,
  type ProviderKeySource,
} from "./providerErrors";
import { createRawLlmStreamRecorder, logRawLlmStream } from "./rawStreamLog";
import { deadlineMessage, runByteLimit } from "../streamRuns";
import { UserFacingError } from "../userFacingError";
import { log } from "../log";
import { safeError } from "../safeError";

installProviderWarningLogger();

/** Keep SDK retry backoff for throttling, but don't repeat a proven account refusal. */
function quotaRefusalRetries(): LanguageModelMiddleware {
  const attempt = async <T>(call: () => PromiseLike<T>): Promise<T> => {
    try { return await call(); }
    catch (error) {
      if (isDeterministicProviderQuota(error) && error instanceof Error) {
        // APICallError exposes this flag to the SDK retry loop. Preserve the
        // actual exception, provider response, stack and cause for its owner.
        Object.defineProperty(error, "isRetryable", { value: false, configurable: true });
      }
      throw error;
    }
  };
  return {
    wrapGenerate: ({ doGenerate }) => attempt(doGenerate),
    wrapStream: ({ doStream }) => attempt(doStream),
  };
}

/**
 * Hands over a model call's usage as soon as the provider reports it, at the
 * end of the call's own stream. streamText passes usage on only in the
 * step's `finish-step`, after the step's tools have answered, and that part
 * never comes when a tool failure, a pause or a stop ends the turn first.
 */
function usageAtModelCallEnd(
  onUsage: (usage: TokenUsage | null) => unknown,
): LanguageModelMiddleware {
  return {
    wrapStream: async ({ doStream }) => {
      const result = await doStream();
      type Part = typeof result.stream extends ReadableStream<infer P> ? P : never;
      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream<Part, Part>({
            transform(part, sink) {
              if (part.type === "finish") {
                // Read leniently: noting the usage must never fail the call
                // it describes.
                const usage: Partial<typeof part.usage> | undefined = part.usage;
                onUsage(
                  tokenUsageOf({
                    inputTokens: usage?.inputTokens?.total,
                    outputTokens: usage?.outputTokens?.total,
                    inputTokenDetails: {
                      cacheReadTokens: usage?.inputTokens?.cacheRead,
                      cacheWriteTokens: usage?.inputTokens?.cacheWrite,
                    },
                  }),
                );
              }
              sink.enqueue(part);
            },
          }),
        ),
      };
    },
  };
}

/**
 * Per-step output limit, or undefined to leave it to the provider.
 *
 * Unset by default: each provider applies its own model-aware ceiling
 * (`@ai-sdk/anthropic` fills in the model's maximum for the required
 * `max_tokens`), which a single shared number cannot track. Operators who want
 * a backstop set `LLM_MAX_OUTPUT_TOKENS`; an unusable value is ignored rather
 * than sent upstream.
 *
 * `adapterDefault` is an adapter's own model-aware ceiling for SDKs that do
 * not fill one in (Bedrock sends no maxTokens unless given one, so Bedrock's
 * small server default would apply); see AiSdkAdapterConfig.
 *
 * `requested` is a limit the caller asks for (StreamChatParams.maxOutputTokens):
 * sent as asked unless the ceiling above is lower.
 */
export function maxOutputTokensFor(
  adapterDefault?: number,
  requested?: number,
): number | undefined {
  const value = Number(process.env.LLM_MAX_OUTPUT_TOKENS);
  const ceiling =
    Number.isSafeInteger(value) && value > 0 ? value : adapterDefault;
  if (requested === undefined) return ceiling;
  return ceiling === undefined ? requested : Math.min(requested, ceiling);
}

/**
 * Tool-call rounds allowed per turn before `stopWhen` halts the run.
 *
 * 16, matching what the Word pane already passes. Document-heavy turns spend
 * several rounds just reading before any real work starts, and when this cap
 * fires the run simply ends — no error, no partial answer — so a value that is
 * merely "usually enough" fails invisibly. Callers may still override it.
 */
export const DEFAULT_MAX_ITERATIONS = 16;

/**
 * User-facing explanation for a turn that ended without finishing, or "" when
 * it ended normally.
 *
 * Exported for tests: the conditions are easy to get subtly wrong, and wrong
 * here means either a spurious warning under every good answer or silence
 * under every bad one.
 */
export function stopNotice(
  iterations: number,
  maxIterations: number,
  finishReason: string | undefined,
  rawFinishReason?: string,
): string {
  // Anthropic pauses a turn whose server-side tools (web search) ran long and
  // reports it as an ordinary "stop".
  if (rawFinishReason === "pause_turn") {
    return "\n\n_Stopped early: the web search for this response ran long. Ask a narrower question to get an answer._";
  }
  if (finishReason === "length") {
    return "\n\n_Stopped early: this response reached the model's output limit. Asking for one part at a time will get the rest._";
  }
  // Reaching the last round while still asking for tools means the model was
  // mid-work when stopWhen cut it off. Reaching it on "stop" means it had
  // finished and the round count is a coincidence, so say nothing.
  if (iterations >= maxIterations && finishReason !== "stop") {
    return `\n\n_Stopped after ${maxIterations} tool-call rounds without finishing. This is a step limit, not a length limit — narrowing the request, or pointing at fewer documents, usually resolves it._`;
  }
  return "";
}

/**
 * Ensure a proxy-closed final SSE event is still visible to SDK parsers.
 * `baseFetch` replaces the global fetch for endpoints that need guarded
 * egress (a user-supplied base URL).
 */
export async function aiSdkFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  baseFetch?: typeof fetch,
): Promise<Response> {
  const response = await (baseFetch ?? fetch)(input, init);
  if (
    !response.body ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  ) {
    return response;
  }

  const decoder = new TextDecoder();
  let buffer = "";
  const partials = new Map<number, { name: string; arguments: string }>();

  const validateToolCalls = (endedCleanly: boolean) => {
    for (const partial of partials.values()) {
      if (!partial.arguments) {
        if (!endedCleanly) {
          throw new Error(
            `LLM stream ended before any arguments arrived for tool "${partial.name}".`,
          );
        }
        continue;
      }
      try {
        JSON.parse(partial.arguments);
      } catch {
        // A clean terminal event proves that the transport delivered the
        // complete provider response. Preserve malformed arguments exactly as
        // sent so AI SDK can emit its recoverable dynamic tool-error instead
        // of preempting its tool-validation path. A stream that just closes is
        // still unsafe: its partial arguments must fail before any tool could
        // run.
        if (!endedCleanly) {
          throw new Error(
            `LLM stream ended with malformed JSON arguments for tool "${partial.name}".`,
          );
        }
      }
      if (!endedCleanly) {
        throw new Error(
          `LLM stream ended before a clean terminal event for tool "${partial.name}".`,
        );
      }
    }
    partials.clear();
  };

  const inspectLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      validateToolCalls(true);
      return;
    }
    if (!data) return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    const choice = (
      event.choices as
        | Array<{
            delta?: { tool_calls?: Array<Record<string, unknown>> };
            finish_reason?: unknown;
          }>
        | undefined
    )?.[0];
    for (const toolCall of choice?.delta?.tool_calls ?? []) {
      const index = typeof toolCall.index === "number" ? toolCall.index : 0;
      const current = partials.get(index) ?? { name: "tool", arguments: "" };
      const fn = toolCall.function as Record<string, unknown> | undefined;
      if (typeof fn?.name === "string") current.name = fn.name;
      if (typeof fn?.arguments === "string") {
        current.arguments += fn.arguments;
      }
      partials.set(index, current);
    }
    if (choice?.finish_reason === "tool_calls") validateToolCalls(true);
  };

  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf("\n")) !== -1) {
          inspectLine(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
        }
        controller.enqueue(chunk);
      },
      flush(controller) {
        buffer += decoder.decode();
        if (buffer.trim()) inspectLine(buffer);
        if (partials.size) validateToolCalls(false);
        controller.enqueue(new Uint8Array([10, 10]));
      },
    }),
  );
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export type AiSdkAdapterConfig = {
  provider: Provider;
  label: string;
  model: Exclude<LanguageModel, string>;
  modelId: string;
  /**
   * Whose key this adapter sends: a user's own, or the deployment's
   * environment key. Recorded on a failure so a refusal of the operator's
   * key is reported and a user's is not (providerFailureLevel).
   */
  keySource?: ProviderKeySource;
  /** Some protocol-compatible gateways reject reasoning request fields. */
  supportsReasoning?: boolean;
  /** The provider's own web search tool. */
  webSearchTool?: (options: { maxUses: number }) => ToolSet[string];
  /** Send stored reasoning on earlier assistant turns; see ConfiguredModel. */
  replayReasoning?: boolean;
  /** Mark the prefix-cache breakpoint with a Bedrock cache point as well. */
  bedrockCachePoint?: boolean;
  /** The adapter accepts Anthropic cache controls on source text blocks. */
  anthropicCachePoint?: boolean;
  /**
   * Provider options every request from this adapter carries, chat and
   * one-shot alike: the data-retention settings chosen in providers.ts.
   */
  requestProviderOptions?: StreamTextProviderOptions;
  /**
   * Output ceiling for a chat step at the given reasoning level, for SDKs
   * that send none by default. LLM_MAX_OUTPUT_TOKENS still wins.
   */
  /**
   * Routers cannot say whether a model can stop reasoning, so one-shot
   * completions always get the reasoning headroom.
   */
  alwaysReasoningHeadroom?: boolean;
  defaultMaxOutputTokens?: (
    reasoning: StreamChatParams["reasoning"],
  ) => number | undefined;
};

/** Per-namespace merge: a later set's fields win within a namespace. */
function mergeProviderOptions(
  ...sets: Array<StreamTextProviderOptions | undefined>
): StreamTextProviderOptions {
  const merged: StreamTextProviderOptions = {};
  for (const set of sets) {
    for (const [namespace, options] of Object.entries(set ?? {})) {
      merged[namespace] = { ...merged[namespace], ...options };
    }
  }
  return merged;
}

type PendingToolExecution = {
  call: NormalizedToolCall;
  resolve: (content: string) => void;
  reject: (error: unknown) => void;
};

/**
 * AI SDK executes all tool calls from a step concurrently. Collect those
 * same-tick executions so the existing provider-neutral runTools contract
 * still receives one batch per model step.
 */
class ToolExecutionBatcher {
  private pending: PendingToolExecution[] = [];
  private scheduled = false;

  constructor(
    private readonly runTools: NonNullable<StreamChatParams["runTools"]>,
    /** Fired synchronously when runTools rejects, before the SDK learns of it. */
    private readonly onFailure?: (error: unknown) => void,
  ) {}

  execute(call: NormalizedToolCall): Promise<string> {
    return new Promise((resolve, reject) => {
      this.pending.push({ call, resolve, reject });
      if (!this.scheduled) {
        this.scheduled = true;
        queueMicrotask(() => void this.flush());
      }
    });
  }

  private async flush(): Promise<void> {
    const pending = this.pending;
    this.pending = [];
    this.scheduled = false;

    try {
      const results = await this.runTools(pending.map(({ call }) => call));
      const byId = new Map(
        results.map((result: NormalizedToolResult) => [
          result.tool_use_id,
          result.content,
        ]),
      );
      for (const item of pending) {
        const content = byId.get(item.call.id);
        if (content === undefined) {
          const error = new Error(
            `Tool ${item.call.name} returned no result for call ${item.call.id}.`,
          );
          this.onFailure?.(error);
          item.reject(error);
        } else {
          item.resolve(content);
        }
      }
    } catch (error) {
      this.onFailure?.(error);
      for (const item of pending) item.reject(error);
    }
  }
}

function normalizeToolInput(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function toAiSdkTools(
  schemas: OpenAIToolSchema[],
  runTools?: StreamChatParams["runTools"],
  sdk?: Pick<typeof AiSdk, "jsonSchema" | "tool">,
  onRunToolsFailure?: (error: unknown) => void,
  inputChecker?: ToolInputChecker,
  /** Tools left without an executor are still defined, so the model's
   *  earlier calls to them stay valid history, but nothing runs them. */
  canExecute: (name: string) => boolean = () => true,
): ToolSet | undefined {
  if (!schemas.length) return undefined;
  if (!sdk) throw new Error("AI SDK tool helpers are unavailable.");
  const batcher = runTools
    ? new ToolExecutionBatcher(runTools, onRunToolsFailure)
    : null;

  return Object.fromEntries(
    schemas.map((schema) => {
      // With a validate function, the SDK refuses a call whose arguments do
      // not match the schema and answers it with the error, as it does for
      // unparseable JSON; see toolInputValidation.ts.
      const validate = inputChecker?.(
        schema.function.name,
        schema.function.parameters,
      );
      const definition = {
        description: schema.function.description,
        inputSchema: sdk.jsonSchema<Record<string, unknown>>(
          schema.function.parameters as never,
          validate ? { validate } : undefined,
        ),
        ...(batcher && canExecute(schema.function.name)
          ? {
              execute: (
                input: Record<string, unknown>,
                { toolCallId }: { toolCallId: string },
              ) =>
                batcher.execute({
                  id: toolCallId,
                  name: schema.function.name,
                  input: normalizeToolInput(input),
                }),
            }
          : {}),
      };
      return [schema.function.name, sdk.tool(definition as never)];
    }),
  );
}

/**
 * The ORIGINAL Error instance from a `tool-error` / `error` part. Re-wrapping
 * it discards error identity, including control-flow and user-facing error
 * types thrown inside runTools (the SDK's tool `execute`).
 */
function rethrowable(error: unknown, label: string): Error {
  return error instanceof Error ? error : new Error(streamErrorMessage(error, label));
}

export const PROVIDER_WEB_SEARCH_TOOL = "web_search";

function webSourcesFrom(output: unknown): WebSource[] {
  // Anthropic returns the result list itself; OpenAI returns an action with
  // the sources it read.
  const items = Array.isArray(output)
    ? output
    : (output as { sources?: unknown } | null)?.sources;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const { url, title } = (item ?? {}) as { url?: unknown; title?: unknown };
    if (typeof url !== "string") return [];
    return [{ url, ...(typeof title === "string" ? { title } : {}) }];
  });
}

/**
 * What a search looked for. OpenAI also reports opening or searching within
 * a page as a web search call; those are labelled with the page.
 */
function webSearchQueryFrom(input: unknown, output?: unknown): string | undefined {
  const action = (output as {
    action?: { query?: unknown; queries?: unknown; url?: unknown };
  } | null)?.action;
  const candidates = [
    (input as { query?: unknown } | null)?.query,
    action?.query,
    Array.isArray(action?.queries) ? action.queries.join(", ") : undefined,
    action?.url,
  ];
  return candidates.find(
    (value): value is string => typeof value === "string" && value !== "",
  );
}

/**
 * Provider-specific hints that let a multi-turn conversation reuse the
 * already-processed prompt prefix instead of paying for it on every turn.
 *
 * OpenAI caches automatically but routes by `prompt_cache_key`; sending the
 * conversation id keeps consecutive turns on the same cache. Anthropic only
 * caches up to an explicit breakpoint, so the last message gets one: it
 * covers the system prompt, tool definitions, and every earlier turn, and
 * the next request hits that prefix as long as it is byte-identical.
 * Providers ignore namespaces they do not own, so both hints are sent.
 * Azure OpenAI reads the OpenAI hint from its own `azure` namespace. Bedrock
 * caches at an explicit cache point too, but most Bedrock models reject one,
 * so that marker is added only when the adapter asks for it.
 */
type StreamTextProviderOptions = NonNullable<
  Parameters<typeof AiSdk.streamText>[0]["providerOptions"]
>;

/**
 * An earlier assistant turn's reasoning becomes a reasoning part ahead of its
 * text, which the OpenAI-compatible adapter sends as `reasoning_content`.
 * Without `replay` the stored reasoning is dropped, so no other provider ever
 * receives it.
 */
function toModelMessage(
  message: LlmMessage,
  replay: boolean,
): AiSdk.UserModelMessage | AiSdk.AssistantModelMessage {
  if (message.role === "user") {
    return { role: "user", content: message.content };
  }
  if (!replay || !message.reasoning) {
    return { role: "assistant", content: message.content };
  }
  return {
    role: "assistant",
    content: [
      { type: "reasoning", text: message.reasoning },
      { type: "text", text: message.content },
    ],
  };
}

export function withPrefixCacheHints(
  params: StreamChatParams,
  options: { replayReasoning?: boolean; bedrockCachePoint?: boolean; sourceCachePoint?: boolean } = {},
): {
  messages: AiSdk.ModelMessage[];
  providerOptions?: StreamTextProviderOptions;
} {
  const messages: (AiSdk.UserModelMessage | AiSdk.AssistantModelMessage)[] =
    params.messages.some((m) => m.reasoning !== undefined)
      ? params.messages.map((m) =>
          toModelMessage(m, options.replayReasoning === true),
        )
      : params.messages;
  if ((!params.conversationId && !params.sourcePrefixLength) || !messages.length) {
    return { messages };
  }
  const last = messages.length - 1;
  const breakpoint = {
    anthropic: { cacheControl: { type: "ephemeral" } },
    ...(options.bedrockCachePoint
      ? { bedrock: { cachePoint: { type: "default" } } }
      : {}),
  };
  const source = messages[0];
  const end = params.sourcePrefixLength;
  if (options.sourceCachePoint && end && Number.isSafeInteger(end) &&
      messages.length === 1 && source.role === "user" && typeof source.content === "string" &&
      end > 0 && end < source.content.length) {
    return {
      messages: [{
        role: "user",
        content: [
          { type: "text", text: source.content.slice(0, end), providerOptions: breakpoint },
          { type: "text", text: source.content.slice(end) },
        ],
      }],
    };
  }
  if (!params.conversationId) return { messages };
  return {
    messages: messages.map((message, index): AiSdk.ModelMessage => {
      if (index !== last) return message;
      return message.role === "assistant"
        ? { role: "assistant", content: message.content, providerOptions: breakpoint }
        : { role: "user", content: message.content, providerOptions: breakpoint };
    }),
    providerOptions: {
      openai: { promptCacheKey: params.conversationId },
      azure: { promptCacheKey: params.conversationId },
    },
  };
}

/**
 * The finish reason onUsage reports for the follow-up step: its tool call
 * records what the finished answer left out and is not a step of the
 * answer's tool loop, so a step budget must not treat it as one.
 */
export const FOLLOW_UP_FINISH_REASON = "follow-up";

/**
 * The finish reason onUsage reports for a step the model finished but whose
 * turn ended before the step did: its tools failed, paused for the user or
 * were stopped. The provider bills those tokens all the same, so they are
 * still reported, once; no step follows, so a step budget must not read it
 * as a step about to run more tools.
 */
export const INTERRUPTED_FINISH_REASON = "interrupted";

export async function streamAiSdk(
  params: StreamChatParams,
  config: AiSdkAdapterConfig,
): Promise<StreamChatResult> {
  const sdk = await import("ai");
  // Internal abort linked to the caller's signal: a runTools failure (e.g. the
  // ask_inputs pause) ends the turn, but the SDK's step loop would fire the
  // NEXT model request before this consumer sees the `tool-error` part — so
  // abort synchronously in the batcher's failure path and keep that first
  // failure (the stream may surface an `abort` part before the `tool-error`).
  const internalAbort = new AbortController();
  const forwardAbort = () => internalAbort.abort(params.abortSignal?.reason);
  if (params.abortSignal?.aborted) forwardAbort();
  else params.abortSignal?.addEventListener("abort", forwardAbort, { once: true });
  const runToolsFailure: { first: { error: unknown } | null } = { first: null };
  const inputChecker = params.tools?.length
    ? await loadToolInputChecker()
    : undefined;
  const functionTools = toAiSdkTools(
    params.tools ?? [],
    params.runTools,
    sdk,
    (error) => {
      runToolsFailure.first ??= { error };
      internalAbort.abort();
    },
    inputChecker,
  );
  const webSearch =
    params.providerWebSearch && config.webSearchTool
      ? {
          tool: config.webSearchTool({
            maxUses: params.providerWebSearch.maxSearches,
          }),
        }
      : null;
  const tools = webSearch
    ? { ...functionTools, [PROVIDER_WEB_SEARCH_TOOL]: webSearch.tool }
    : functionTools;
  const emitWebSearch = (event: ProviderWebSearchEvent) =>
    params.callbacks?.onWebSearch?.(event);
  // An exception that merely LOOKS like an abort (name "AbortError" or
  // isAbortError's exact message) must not take streaming.ts's silent
  // user-cancel path unless the caller's signal really is aborted.
  const guardAbortShaped = (e: Error): Error =>
    params.abortSignal?.aborted ||
    (e.name !== "AbortError" && e.message !== "Stream aborted.")
      ? e
      : new Error(
          e.message === "Stream aborted."
            ? "Stream aborted. (no abort was requested; treated as an error)"
            : e.message,
          { cause: e },
        );
  const cacheHints = withPrefixCacheHints(params, {
    replayReasoning: config.replayReasoning,
    bedrockCachePoint: config.bedrockCachePoint,
    sourceCachePoint: config.anthropicCachePoint || config.bedrockCachePoint,
  });
  const providerOptions = mergeProviderOptions(
    cacheHints.providerOptions,
    config.provider === "openrouter"
      ? {
          // OpenRouter's adapter does not consume AI SDK's call-level
          // `reasoning` option. Its per-request namespace is merged into the
          // outbound body, so mirror the selected level there as well.
          openrouter: {
            reasoning: { effort: params.reasoning ?? "none" },
          },
        }
      : undefined,
    config.requestProviderOptions,
  );
  const rawStreamRecorder = createRawLlmStreamRecorder({
    provider: config.provider,
    model: config.modelId,
  });
  let fullText = "";
  let iteration = 0;
  const openReasoningBlocks = new Set<string>();
  // Everything the model sends in this call (answer, reasoning and streamed
  // tool arguments) counts against the run ceiling, whether or not the engine
  // turns it into frames, and the provider request is cut off past it.
  let producedBytes = 0;
  const countProduced = (text: string) => {
    producedBytes += Buffer.byteLength(text);
    if (producedBytes <= runByteLimit()) return;
    internalAbort.abort();
    throw new UserFacingError(deadlineMessage("output_limit"));
  };
  const maxIterations = params.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  let lastFinishReason: string | undefined;
  let lastRawFinishReason: string | undefined;
  // The usage of each model call whose step has not reported it yet, oldest
  // first: the SDK may be a call ahead of the parts this loop has read.
  const unreportedUsage: Array<TokenUsage | null> = [];
  /**
   * Reports a step the model finished but the turn did not: its tools
   * failed, paused or were stopped before its `finish-step`. Nothing is left
   * of a step that reported for itself, so each step counts once.
   */
  const forwardUnfinishedStepUsage = (finishReason: string) => {
    for (const usage of unreportedUsage.splice(0)) {
      if (usage) params.callbacks?.onUsage?.(usage, finishReason);
    }
  };

  try {
    // Everything but the conversation and its step limits, shared by the
    // answer and its follow-up step.
    const callOptions = {
      model: sdk.wrapLanguageModel({
        model: config.model,
        middleware: [
          usageAtModelCallEnd((usage) => unreportedUsage.push(usage)),
          providerDeadlines(params.callbacks?.onActivity),
          quotaRefusalRetries(),
        ],
      }),
      system: params.systemPrompt,
      ...(Object.keys(providerOptions).length
        ? { providerOptions }
        : {}),
      maxOutputTokens: maxOutputTokensFor(
        config.defaultMaxOutputTokens?.(params.reasoning),
        params.maxOutputTokens,
      ),
      abortSignal: internalAbort.signal,
      reasoning:
        config.supportsReasoning === false
          ? undefined
          : // The OpenAI adapter and API support `max`, while AI SDK Core 7's
            // shared call-options type still omits it. Preserve the runtime
            // value across that temporary upstream type mismatch.
            ((params.reasoning ?? "none") as
              | "provider-default"
              | Exclude<NonNullable<StreamChatParams["reasoning"]>, "max">
              | undefined),
      include: { rawChunks: true },
      // Without an onError, streamText's default is `console.error(error)`:
      // the raw provider error is logged before the same failure reaches the
      // "error" part below, where it is classified and logged once with the
      // fields that are safe to keep (MIKE-BACKEND-C). Every failure still
      // arrives through fullStream.
      onError: () => {},
    };
    const result = sdk.streamText({
      ...callOptions,
      messages: cacheHints.messages,
      tools,
      stopWhen: sdk.stepCountIs(maxIterations),
      ...(params.finishWithoutToolsOnLastStep
        ? {
            prepareStep: ({ stepNumber }: { stepNumber: number }) =>
              // Removing tools instead would break providers that reject a
              // history of calls to a tool the request no longer defines.
              stepNumber === maxIterations - 1
                ? { toolChoice: "none" as const }
                : undefined,
          }
        : {}),
    });

    const logRaw = (payload: unknown) => {
      logRawLlmStream({
        provider: config.provider,
        model: config.modelId,
        iteration: Math.max(0, iteration - 1),
        label: "ai_sdk_raw",
        payload,
      });
      rawStreamRecorder?.record({
        iteration: Math.max(0, iteration - 1),
        label: "ai_sdk_raw",
        payload,
      });
    };
    const forwardUsage = (
      part: Extract<AiSdk.TextStreamPart<ToolSet>, { type: "finish-step" }>,
      finishReason: string = part.finishReason,
    ) => {
      // The step reports for itself; nothing of it is left to report.
      unreportedUsage.shift();
      const usage = tokenUsageOf(part.usage);
      if (usage) params.callbacks?.onUsage?.(usage, finishReason);
    };

    for await (const part of result.stream) {
      switch (part.type) {
        case "start-step":
          iteration += 1;
          break;
        case "raw":
          logRaw(part.rawValue);
          break;
        case "text-delta":
          countProduced(part.text);
          fullText += part.text;
          params.callbacks?.onContentDelta?.(part.text);
          break;
        case "reasoning-start":
          openReasoningBlocks.add(part.id);
          break;
        case "reasoning-delta":
          countProduced(part.text);
          openReasoningBlocks.add(part.id);
          params.callbacks?.onReasoningDelta?.(part.text);
          break;
        case "tool-input-delta":
          countProduced(part.delta);
          break;
        case "reasoning-end":
          if (openReasoningBlocks.delete(part.id)) {
            params.callbacks?.onReasoningBlockEnd?.();
          }
          break;
        case "tool-input-start":
          if (!part.providerExecuted) {
            params.callbacks?.onToolInputStart?.({
              id: part.id,
              name: part.toolName,
            });
          }
          break;
        case "tool-call": {
          if (part.providerExecuted) {
            if (part.toolName === PROVIDER_WEB_SEARCH_TOOL) {
              emitWebSearch({
                kind: "search_started",
                id: part.toolCallId,
                query: webSearchQueryFrom(part.input),
              });
            }
            break;
          }
          const call: NormalizedToolCall = {
            id: part.toolCallId,
            name: part.toolName,
            input: normalizeToolInput(part.input),
            ...(part.invalid ? { invalid: true as const } : {}),
          };
          params.callbacks?.onToolCallStart?.(call);
          break;
        }
        case "tool-result":
          if (part.providerExecuted && part.toolName === PROVIDER_WEB_SEARCH_TOOL) {
            emitWebSearch({
              kind: "search_finished",
              id: part.toolCallId,
              query: webSearchQueryFrom(part.input, part.output),
              results: webSourcesFrom(part.output),
              failed: false,
            });
          }
          break;
        case "source":
          // Anthropic also reports every search result it was shown as a
          // source, marked by its page age; the ones it cites carry none.
          if (
            part.sourceType === "url" &&
            !(
              part.providerMetadata?.anthropic &&
              "pageAge" in part.providerMetadata.anthropic
            )
          ) {
            emitWebSearch({
              kind: "cited_source",
              source: {
                url: part.url,
                ...(part.title ? { title: part.title } : {}),
              },
            });
          }
          break;
        case "finish-step":
          forwardUsage(part);
          lastFinishReason = part.finishReason;
          lastRawFinishReason = part.rawFinishReason;
          break;
        // A tool's own failure is not the model provider's: a search tool
        // answering 401 says nothing about our LLM key, so this path keeps the
        // executor error rather than blaming the user's credentials.
        case "tool-error":
          // A failed provider-run search (rate limit, too many uses) is
          // reported to the model by the provider itself; the turn goes on.
          if (part.providerExecuted) {
            if (part.toolName === PROVIDER_WEB_SEARCH_TOOL) {
              emitWebSearch({
                kind: "search_finished",
                id: part.toolCallId,
                query: webSearchQueryFrom(part.input),
                results: [],
                failed: true,
              });
            }
            break;
          }
          // `dynamic: true` = the SDK synthesized this part for a call it could
          // not dispatch (unknown tool / unparseable input); it already queued
          // the error as that call's result and continues the loop so the
          // model can recover. Mike's tools are static, so only a genuine
          // execute() failure reaches the throw.
          if ((part as { dynamic?: boolean }).dynamic === true) break;
          runToolsFailure.first ??= { error: part.error };
          throw guardAbortShaped(rethrowable(part.error, config.label));
        case "error":
          throw guardAbortShaped(
            outputLimitRefusal(part.error) ??
              toProviderStreamError(part.error, config),
          );
        case "abort": {
          const stalled = params.abortSignal?.aborted
            ? null
            : asProviderStallError(part.reason, config);
          if (stalled) throw stalled;
          const error = new Error(part.reason || "Stream aborted.");
          error.name = "AbortError";
          throw error;
        }
      }
    }

    for (const id of openReasoningBlocks) {
      openReasoningBlocks.delete(id);
      params.callbacks?.onReasoningBlockEnd?.();
    }
    // A run halted by stopWhen, or cut off at the output ceiling, otherwise
    // ends exactly like a finished one: streamText just stops and this
    // function returns whatever text happened to accumulate. That renders as
    // a bare "Completed in N steps" with no answer and no error, which is
    // indistinguishable from the model having nothing to say. Name it instead.
    const notice = stopNotice(
      iteration,
      maxIterations,
      lastFinishReason,
      lastRawFinishReason,
    );
    if (notice) {
      fullText += notice;
      if (params.callbacks?.onStopNotice) params.callbacks.onStopNotice(notice);
      else params.callbacks?.onContentDelta?.(notice);
    }

    // Only an answer the model finished on its own is checked: one cut off
    // or halted is already explained by its notice. A run whose last step
    // had to be tool-free has no step left for one.
    const followUp =
      !notice &&
      lastFinishReason === "stop" &&
      !(params.finishWithoutToolsOnLastStep && iteration >= maxIterations)
        ? params.followUp?.(fullText)
        : null;
    if (followUp && functionTools?.[followUp.tool]) {
      try {
        const answerMessages = await result.responseMessages;
        // The provider's own search runs wherever it is defined, so it is
        // defined only when the answer's history already holds its calls.
        const searched = answerMessages.some(
          (message) =>
            message.role === "assistant" &&
            Array.isArray(message.content) &&
            message.content.some(
              (part) =>
                part.type === "tool-call" &&
                part.toolName === PROVIDER_WEB_SEARCH_TOOL,
            ),
        );
        const followUpTools = toAiSdkTools(
          params.tools ?? [],
          params.runTools,
          sdk,
          (error) => {
            runToolsFailure.first ??= { error };
            internalAbort.abort();
          },
          inputChecker,
          (name) => name === followUp.tool,
        );
        const followUpResult = sdk.streamText({
          ...callOptions,
          messages: [
            ...cacheHints.messages,
            ...answerMessages,
            { role: "user", content: followUp.instruction },
          ],
          tools:
            webSearch && searched
              ? { ...followUpTools, [PROVIDER_WEB_SEARCH_TOOL]: webSearch.tool }
              : followUpTools,
          // The step's tool runs; the model is not asked again.
          stopWhen: sdk.stepCountIs(1),
        });
        // Only the step's own tool and its usage are forwarded: its text
        // and reasoning come after the finished answer and are not part of
        // it, and no other tool runs in it.
        for await (const part of followUpResult.stream) {
          const ownTool =
            "toolName" in part &&
            part.toolName === followUp.tool &&
            !part.providerExecuted;
          switch (part.type) {
            case "start-step":
              iteration += 1;
              break;
            case "raw":
              logRaw(part.rawValue);
              break;
            case "tool-input-start":
              if (ownTool) {
                params.callbacks?.onToolInputStart?.({
                  id: part.id,
                  name: part.toolName,
                });
              }
              break;
            case "tool-call":
              if (ownTool) {
                params.callbacks?.onToolCallStart?.({
                  id: part.toolCallId,
                  name: part.toolName,
                  input: normalizeToolInput(part.input),
                  ...(part.invalid ? { invalid: true as const } : {}),
                });
              }
              break;
            case "finish-step":
              forwardUsage(part, FOLLOW_UP_FINISH_REASON);
              break;
            case "tool-error":
              if (
                part.providerExecuted ||
                (part as { dynamic?: boolean }).dynamic === true
              ) {
                break;
              }
              throw part.error;
            case "error":
              throw part.error;
            case "abort": {
              const error = new Error(part.reason || "Stream aborted.");
              error.name = "AbortError";
              throw error;
            }
          }
        }
      } catch (error) {
        // The follow-up's model call was made, whatever became of its tool.
        forwardUnfinishedStepUsage(FOLLOW_UP_FINISH_REASON);
        // A stop the user asked for still ends the turn. Any other failure
        // leaves the finished answer as it is.
        if (params.abortSignal?.aborted) throw error;
        runToolsFailure.first = null;
        log.warn("llm/follow-up", "follow-up step failed; answer kept", {
          provider: config.provider,
          category: safeError(error).category,
        });
      }
    }
    await rawStreamRecorder?.flush("completed");
    return { fullText };
  } catch (error) {
    internalAbort.abort();
    forwardUnfinishedStepUsage(INTERRUPTED_FINISH_REASON);
    // Only model-provider failures are eligible for API-key/quota guidance.
    // Tool failures (including pauses) retain their original identity.
    const fatal = runToolsFailure.first
      ? guardAbortShaped(rethrowable(runToolsFailure.first.error, config.label))
      : guardAbortShaped(
          outputLimitRefusal(error) ?? toProviderStreamError(error, config),
        );
    await rawStreamRecorder?.flush("error", fatal);
    throw fatal;
  } finally {
    params.abortSignal?.removeEventListener("abort", forwardAbort);
  }
}

/** The AI SDK's usage as LiTT reports it, or null when it reports none. */
function tokenUsageOf(
  usage:
    | {
        inputTokens: number | undefined;
        outputTokens: number | undefined;
        inputTokenDetails?: {
          cacheReadTokens: number | undefined;
          cacheWriteTokens: number | undefined;
        };
      }
    | undefined,
): TokenUsage | null {
  if (!usage || (usage.inputTokens === undefined && usage.outputTokens === undefined)) {
    return null;
  }
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    ...(usage.inputTokenDetails?.cacheReadTokens !== undefined &&
      { cacheReadTokens: usage.inputTokenDetails.cacheReadTokens }),
    ...(usage.inputTokenDetails?.cacheWriteTokens !== undefined &&
      { cacheWriteTokens: usage.inputTokenDetails.cacheWriteTokens }),
  };
}

/**
 * The output-limit refusal a provider's fetch raised while its answer was
 * being read, whether the SDK passed it on or wrapped it in its own error.
 */
function outputLimitRefusal(error: unknown): UserFacingError | undefined {
  const message = deadlineMessage("output_limit");
  for (let depth = 0, e = error; e instanceof Error && depth < 5; depth += 1, e = e.cause) {
    if (e instanceof UserFacingError && e.message === message) return e;
  }
  return undefined;
}

export async function completeAiSdkText(
  params: {
    systemPrompt?: string;
    user: string;
    maxTokens?: number;
    abortSignal?: AbortSignal;
    onUsage?: (usage: CompletionUsage) => void;
    images?: { data: Uint8Array; mediaType: string }[];
  },
  config: AiSdkAdapterConfig,
): Promise<string> {
  const { generateText, wrapLanguageModel } = await import("ai");
  const reasoning =
    config.supportsReasoning === false
      ? undefined
      : normalizeReasoningLevelForModel(config.modelId, "none");
  const requested = params.maxTokens ?? 512;
  let result: Awaited<ReturnType<typeof generateText>>;
  try {
    result = await generateText({
      model: wrapLanguageModel({ model: config.model, middleware: quotaRefusalRetries() }),
      system: params.systemPrompt,
      ...(params.images?.length
        ? {
            messages: [
              {
                role: "user" as const,
                content: [
                  { type: "text" as const, text: params.user },
                  ...params.images.map((image) => ({ type: "image" as const, image: image.data, mediaType: image.mediaType })),
                ],
              },
            ],
          }
        : { prompt: params.user }),
      abortSignal: params.abortSignal,
      // Some models cannot turn thinking off ("none" is normalized to the
      // lowest level they accept), and thinking is output too. Without
      // headroom a short call — a 64-token title — can spend its whole
      // allowance thinking and return no text. The cap is only a ceiling, so
      // the headroom costs nothing unless the model actually uses it.
      maxOutputTokens:
        config.alwaysReasoningHeadroom || (reasoning && reasoning !== "none")
          ? requested + COMPLETION_REASONING_HEADROOM_TOKENS
          : requested,
      reasoning: reasoning as
        | Exclude<NonNullable<StreamChatParams["reasoning"]>, "max">
        | undefined,
      ...(config.requestProviderOptions
        ? { providerOptions: config.requestProviderOptions }
        : {}),
    });
  } catch (error) {
    // The provider's own error, unconverted (callers classify it), with
    // whose key was sent recorded on it for the reporting level.
    throw withKeySource(
      outputLimitRefusal(error) ?? error,
      config.keySource,
      config.provider,
    );
  }
  if (params.onUsage) {
    // Recording usage never changes the answer: a callback that throws is ignored.
    const usage = result.totalUsage ?? result.usage;
    try {
      const cacheRead = usage?.inputTokenDetails?.cacheReadTokens;
      const cacheWrite = usage?.inputTokenDetails?.cacheWriteTokens;
      params.onUsage({
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        // Only a cache the provider actually used is reported.
        ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
        ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
      });
    } catch {
      /* usage is a record, not part of the answer */
    }
  }
  return result.text;
}

/**
 * Extra output allowance for one-shot completions on models that always
 * reason (Opus 5.5, Fable 5.2/5.1, GPT-6 Astra/Sol 6.1 — directly, or through
 * Bedrock, Vertex, Foundry, Azure or a router). 4,096 matches what
 * @ai-sdk/amazon-bedrock adds on top of a thinking budget for the answer.
 */
export const COMPLETION_REASONING_HEADROOM_TOKENS = 4_096;
