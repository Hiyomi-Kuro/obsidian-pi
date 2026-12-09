import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api } from "@earendil-works/pi-ai";

export type ProviderApi = Extract<Api, "openai-completions" | "anthropic-messages" | "google-generative-ai" | "openai-responses">;
export type NetworkMode = "auto" | "web" | "requestUrl";
export type PermissionMode = "read-only" | "confirm" | "auto";

export interface ModelConfig {
	id: string;
	name?: string;
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
}

export interface ProviderConfig {
	id: string;
	name: string;
	api: ProviderApi;
	baseUrl: string;
	apiKey: string;
	models: ModelConfig[];
	headers?: Record<string, string>;
	network: NetworkMode;
}

export interface PiSettings {
	providers: ProviderConfig[];
	activeProviderId: string;
	activeModelId: string;
	thinkingLevel: ThinkingLevel;
	permissionMode: PermissionMode;
	writeAllowlist: string[];
	readableFolders: string[];
	dataDir: string;
	maxToolResultChars: number;
	contextBudgetTokens: number;
	compactionEnabled: boolean;
	skillsEnabled: boolean;
	agentsMdEnabled: boolean;
	showThinking: boolean;
	showToolDetails: boolean;
	disabledTools: string[];
	systemPromptAppendix: string;
	temperature: number;
	rememberKeys: boolean;
	ephemeralKeys: Record<string, string>;
}

export const DEFAULT_SETTINGS: PiSettings = {
	providers: [],
	activeProviderId: "",
	activeModelId: "",
	thinkingLevel: "off",
	permissionMode: "confirm",
	writeAllowlist: [],
	readableFolders: [],
	dataDir: "Pi",
	maxToolResultChars: 20000,
	contextBudgetTokens: 120000,
	compactionEnabled: true,
	skillsEnabled: true,
	agentsMdEnabled: true,
	showThinking: true,
	showToolDetails: true,
	disabledTools: [],
	systemPromptAppendix: "",
	temperature: 0.7,
	rememberKeys: true,
	ephemeralKeys: {},
};

export function getActiveProvider(settings: PiSettings): ProviderConfig | undefined {
	return settings.providers.find((provider) => provider.id === settings.activeProviderId);
}

export function getActiveModel(settings: PiSettings): ModelConfig | undefined {
	return getActiveProvider(settings)?.models.find((model) => model.id === settings.activeModelId);
}

export function normalizeSettings(data: Partial<PiSettings> | null): PiSettings {
	const merged: PiSettings = { ...DEFAULT_SETTINGS, ...(data ?? {}) };
	merged.providers = (merged.providers ?? []).map((provider) => ({
		...provider,
		name: provider.name || provider.id,
		baseUrl: (provider.baseUrl ?? "").replace(/\/+$/, ""),
		models: provider.models ?? [],
		network: provider.network ?? "auto",
	}));
	if (!merged.providers.some((provider) => provider.id === merged.activeProviderId)) {
		merged.activeProviderId = merged.providers[0]?.id ?? "";
		merged.activeModelId = merged.providers[0]?.models[0]?.id ?? "";
	}
	const active = merged.providers.find((provider) => provider.id === merged.activeProviderId);
	if (!active?.models.some((model) => model.id === merged.activeModelId)) {
		merged.activeModelId = active?.models[0]?.id ?? "";
	}
	merged.writeAllowlist = (merged.writeAllowlist ?? []).map((entry) => entry.trim()).filter(Boolean);
	merged.readableFolders = (merged.readableFolders ?? []).map((entry) => entry.trim()).filter(Boolean);
	merged.disabledTools = merged.disabledTools ?? [];
	if (typeof merged.temperature !== "number") merged.temperature = 0.7;
	return merged;
}

export interface Preset {
	id: string;
	name: string;
	api: ProviderApi;
	baseUrl: string;
	models: ModelConfig[];
}

/** Starting points; users can edit every field. */
export const PROVIDER_PRESETS: Preset[] = [
	{
		id: "openai",
		name: "OpenAI",
		api: "openai-responses",
		baseUrl: "https://api.openai.com/v1",
		models: [
			{ id: "gpt-5", contextWindow: 400000, maxTokens: 128000, reasoning: true },
			{ id: "gpt-5-mini", contextWindow: 400000, maxTokens: 128000, reasoning: true },
		],
	},
	{
		id: "anthropic",
		name: "Anthropic",
		api: "anthropic-messages",
		baseUrl: "https://api.anthropic.com",
		models: [
			{ id: "claude-sonnet-4-5", contextWindow: 200000, maxTokens: 64000, reasoning: true },
			{ id: "claude-haiku-4-5", contextWindow: 200000, maxTokens: 32000, reasoning: true },
		],
	},
	{
		id: "google",
		name: "Google Gemini",
		api: "google-generative-ai",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		models: [{ id: "gemini-2.5-flash", contextWindow: 1048576, maxTokens: 65536, reasoning: true }],
	},
	{
		id: "deepseek",
		name: "DeepSeek",
		api: "openai-completions",
		baseUrl: "https://api.deepseek.com",
		models: [{ id: "deepseek-chat", contextWindow: 128000, maxTokens: 8192 }],
	},
	{ id: "openrouter", name: "OpenRouter", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", models: [] },
	{ id: "opencode-go", name: "OpenCode Go", api: "openai-completions", baseUrl: "https://opencode.ai/inference/openai/v1", models: [] },
	{ id: "ollama", name: "Ollama", api: "openai-completions", baseUrl: "http://localhost:11434/v1", models: [] },
	{ id: "lmstudio", name: "LM Studio", api: "openai-completions", baseUrl: "http://localhost:1234/v1", models: [] },
	{ id: "openai-compatible", name: "OpenAI compatible", api: "openai-completions", baseUrl: "", models: [] },
	{ id: "anthropic-compatible", name: "Anthropic compatible", api: "anthropic-messages", baseUrl: "", models: [] },
];
