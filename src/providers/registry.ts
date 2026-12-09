import {
	createModels,
	createProvider,
	type Api,
	type FetchFunction,
	type Model,
	type MutableModels,
	type ProviderStreams,
} from "@earendil-works/pi-ai";
import { streamSimple as openaiCompletions } from "@earendil-works/pi-ai/api/openai-completions";
import { streamSimple as openaiResponses } from "@earendil-works/pi-ai/api/openai-responses";
import { streamSimple as anthropicMessages } from "@earendil-works/pi-ai/api/anthropic-messages";
import { streamSimple as googleGenAi } from "@earendil-works/pi-ai/api/google-generative-ai";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { ModelConfig, PiSettings, ProviderConfig } from "../types";

const API_IMPLEMENTATIONS: Record<string, ProviderStreams> = {
	"openai-completions": {
		stream: openaiCompletions as unknown as ProviderStreams["stream"],
		streamSimple: openaiCompletions,
	},
	"openai-responses": {
		stream: openaiResponses as unknown as ProviderStreams["stream"],
		streamSimple: openaiResponses,
	},
	"anthropic-messages": {
		stream: anthropicMessages as unknown as ProviderStreams["stream"],
		streamSimple: anthropicMessages,
	},
	"google-generative-ai": {
		stream: googleGenAi as unknown as ProviderStreams["stream"],
		streamSimple: googleGenAi,
	},
};

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export function buildModel(provider: ProviderConfig, model: ModelConfig): Model<Api> {
	return {
		id: model.id,
		name: model.name?.trim() || model.id,
		api: provider.api,
		provider: provider.id,
		baseUrl: provider.baseUrl.replace(/\/+$/, ""),
		input: ["text"],
		cost: ZERO_COST,
		contextWindow: model.contextWindow ?? 128000,
		maxTokens: model.maxTokens ?? 8192,
		reasoning: Boolean(model.reasoning),
	} as Model<Api>;
}

/**
 * Wraps the official `Models` collection: one Pi provider per configured
 * provider, each using the official adapter for its API family.
 */
export class ProviderRegistry {
	private models: MutableModels;
	private signature = "";

	constructor(
		private readonly getSettings: () => PiSettings,
		private readonly getFetch: (providerId: string) => FetchFunction,
	) {
		this.models = createModels();
		this.rebuild();
	}

	rebuild(): void {
		const settings = this.getSettings();
		const signature = JSON.stringify(settings.providers.map((p) => [p.id, p.api, p.baseUrl, p.models.map((m) => m.id), p.headers]));
		if (signature === this.signature) return;
		this.signature = signature;
		this.models = createModels();
		for (const provider of settings.providers) {
			if (!provider.baseUrl) continue;
			const streams = API_IMPLEMENTATIONS[provider.api];
			if (!streams) continue;
			const keyless = provider.apiKey.trim() === "";
			try {
				this.models.setProvider(
					createProvider({
						id: provider.id,
						name: provider.name || provider.id,
						baseUrl: provider.baseUrl.replace(/\/+$/, ""),
						headers: provider.headers,
						auth: {
							apiKey: {
								name: `${provider.name} API key`,
								resolve: async ({ credential }) => {
									const key = credential?.key?.trim() ?? provider.apiKey.trim() ?? (keyless ? "local" : undefined);
									if (!key) return undefined;
									return { auth: { apiKey: key } };
								},
							},
						},
						models: provider.models.map((model) => buildModel(provider, model)),
						api: { [provider.api]: streams } as Record<Api, ProviderStreams>,
					}),
				);
			} catch (error) {
				console.error(`[obsidian-pi] could not register provider ${provider.id}`, error);
			}
		}
	}

	getModels(): MutableModels {
		this.rebuild();
		return this.models;
	}

	getActiveModel(): Model<Api> | undefined {
		this.rebuild();
		const settings = this.getSettings();
		const found = settings.activeProviderId && settings.activeModelId
			? this.models.getModel(settings.activeProviderId, settings.activeModelId)
			: undefined;
		return found ?? this.models.getModels()[0];
	}

	/** Stream function handed to the official agent loop. */
	createStreamFn(): StreamFn {
		return (model, context, options) => {
			const fetch = this.getFetch(model.provider);
			return this.getModels().streamSimple(model, context, { ...options, fetch });
		};
	}

	/** API key for a provider, used by the credential resolver. */
	apiKeyFor(providerId: string): string | undefined {
		return this.getSettings().providers.find((provider) => provider.id === providerId)?.apiKey || undefined;
	}
}

/** Fetch the provider's model list for the settings UI. */
export async function fetchModelList(
	provider: ProviderConfig,
	fetchImpl: FetchFunction,
): Promise<{ id: string; contextWindow?: number }[]> {
	const base = provider.baseUrl.replace(/\/+$/, "");
	const headers: Record<string, string> = { ...(provider.headers ?? {}) };
	if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
	if (provider.api === "anthropic-messages") {
		if (provider.apiKey) headers["x-api-key"] = provider.apiKey;
		headers["anthropic-version"] = "2023-06-01";
	}
	const response = await fetchImpl(`${base}/models`, { headers });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const json = (await response.json()) as { data?: { id: string; context_length?: number }[]; models?: { name: string }[] };
	if (json.data) return json.data.map((model) => ({ id: model.id, contextWindow: model.context_length }));
	if (json.models) return json.models.map((model) => ({ id: model.name.replace(/^models\//, "") }));
	return [];
}
