// Which saved-key provider a model runs on: the one place that maps a model to
// the credential a call for it sends.

import type { Provider } from "./llm";
import { getConfiguredModel } from "./llm/registry";
import { normalizeApiKeyProvider, type ApiKeyProvider } from "./providerCredentials/index";

/**
 * The saved-key provider whose key a model runs on, or null when the model
 * authenticates on the operator's side (Ollama, a declared endpoint with its
 * own key or none).
 */
export function keyProviderFor(provider: Provider, model: string): ApiKeyProvider | null {
    if (provider === "ollama") return null;
    if (provider === "openai-compatible") {
        const configured = getConfiguredModel(model);
        if (!configured || configured.apiKey || configured.apiKeyEnv) return null;
        return configured.apiKeyProvider
            ? normalizeApiKeyProvider(String(configured.apiKeyProvider))
            : null;
    }
    return normalizeApiKeyProvider(provider);
}
