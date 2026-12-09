import { Agent, type AgentEvent, type AgentMessage } from "@earendil-works/pi-agent-core";
import type { Api, ImageContent, Model, Usage } from "@earendil-works/pi-ai";
import type { App } from "obsidian";
import { VaultFs, toVaultPath } from "./core";
import type { PermissionManager } from "./core";
import type { PiSettings } from "./types";
import type { ProviderRegistry } from "./providers/registry";
import { SessionStore, deriveTitle, type SessionMeta } from "./sessions";
import { SkillLoader, type SkillEntry } from "./skills";
import { buildSystemPrompt, compactMessages } from "./context";
import { ChangeJournal, createToolSet } from "./tools";
import { estimateTokens } from "./util";

/* ------------------------------------------------------------- backups */

export interface ChangeRecord {
	id: string;
	path: string;
	before: string;
	after: string;
	at: number;
	tool: string;
}

/**
 * Keeps the "before" text of agent writes so the user can undo them. A copy of
 * each replaced file also lands in `<dataDir>/backups/`, so an undo survives a
 * restart. Old snapshots are pruned.
 */
export class BackupService {
	private entries: ChangeRecord[] = [];
	private counter = 0;

	constructor(
		private readonly app: App,
		private readonly getSettings: () => PiSettings,
		private readonly limit = 20,
	) {}

	list(): readonly ChangeRecord[] {
		return this.entries;
	}

	latest(): ChangeRecord | undefined {
		return this.entries[this.entries.length - 1];
	}

	async record(path: string, before: string, after: string, tool: string): Promise<ChangeRecord> {
		const entry: ChangeRecord = { id: `${Date.now().toString(36)}-${this.counter++}`, path, before, after, at: Date.now(), tool };
		this.entries.push(entry);
		if (this.entries.length > this.limit) this.entries.shift();
		try {
			const folder = `${this.getSettings().dataDir}/backups`;
			if (!(await this.app.vault.adapter.exists(folder))) await this.app.vault.adapter.mkdir(folder);
			const stamp = new Date(entry.at).toISOString().replace(/[:.]/g, "-");
			await this.app.vault.adapter.write(`${folder}/${stamp}-${path.replace(/\//g, "__")}`, before);
		} catch (error) {
			console.warn("[obsidian-pi] backup not persisted", error);
		}
		return entry;
	}

	async undo(): Promise<ChangeRecord | null> {
		const entry = this.entries.pop();
		if (!entry) return null;
		await this.app.vault.adapter.write(toVaultPath(entry.path), entry.before);
		return entry;
	}
}

/* ---------------------------------------------------------- controller */

export interface AgentSnapshot {
	sessionId: string | null;
	sessionTitle: string;
	messages: AgentMessage[];
	streamingMessage?: AgentMessage;
	isStreaming: boolean;
	error?: string;
	status: string;
	usage: Usage;
	modelLabel: string;
	thinkingLevel: PiSettings["thinkingLevel"];
	contextWindow: number;
}

export interface ControllerDeps {
	app: App;
	getSettings: () => PiSettings;
	registry: ProviderRegistry;
	sessions: SessionStore;
	skills: SkillLoader;
	permissions: PermissionManager;
	backups: BackupService;
	changes: ChangeJournal;
	fs: VaultFs;
}

const EMPTY_USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function addUsage(total: Usage, usage: Usage | undefined): Usage {
	if (!usage) return total;
	return {
		input: total.input + usage.input,
		output: total.output + usage.output,
		cacheRead: total.cacheRead + usage.cacheRead,
		cacheWrite: total.cacheWrite + usage.cacheWrite,
		totalTokens: total.totalTokens + usage.totalTokens,
		cost: {
			input: total.cost.input + usage.cost.input,
			output: total.cost.output + usage.cost.output,
			cacheRead: total.cost.cacheRead + usage.cost.cacheRead,
			cacheWrite: total.cost.cacheWrite + usage.cost.cacheWrite,
			total: total.cost.total + usage.cost.total,
		},
	};
}

/**
 * Owns the live pi `Agent`.
 *
 * The official loop performs tool selection, multi-turn tool calls and abort.
 * This class supplies the stream function, tools, context and persistence, and
 * exposes a snapshot for the chat view.
 */
export class AgentController {
	private agent: Agent | null = null;
	private unsubscribe: (() => void) | null = null;
	private listeners = new Set<(snapshot: AgentSnapshot) => void>();
	private session: SessionMeta | null = null;
	private persistedCount = 0;
	private streaming = false;
	private error: string | undefined;
	private status = "";
	private usage: Usage = EMPTY_USAGE;
	private skills: SkillEntry[] = [];

	constructor(private readonly deps: ControllerDeps) {}

	subscribe(listener: (snapshot: AgentSnapshot) => void): () => void {
		this.listeners.add(listener);
		listener(this.snapshot());
		return () => this.listeners.delete(listener);
	}

	snapshot(): AgentSnapshot {
		const model = this.deps.registry.getActiveModel();
		return {
			sessionId: this.session?.id ?? null,
			sessionTitle: this.session?.title ?? "Obsidian Pi",
			messages: this.agent?.state.messages ?? [],
			streamingMessage: this.agent?.state.streamingMessage,
			isStreaming: this.streaming,
			error: this.error ?? this.agent?.state.errorMessage,
			status: this.status,
			usage: this.usage,
			modelLabel: model ? `${model.provider}/${model.id}` : "no model",
			thinkingLevel: this.deps.getSettings().thinkingLevel,
			contextWindow: model?.contextWindow ?? 0,
		};
	}

	private notify(): void {
		const snapshot = this.snapshot();
		for (const listener of this.listeners) {
			try {
				listener(snapshot);
			} catch (error) {
				console.error("[obsidian-pi] listener failed", error);
			}
		}
	}

	private setStatus(status: string): void {
		this.status = status;
		this.notify();
	}

	async ensureSession(): Promise<SessionMeta> {
		if (this.session) return this.session;
		const sessions = await this.deps.sessions.list();
		if (sessions.length > 0) {
			await this.openSession(sessions[0].id);
		} else {
			await this.openSession(null);
		}
		return this.session!;
	}

	async openSession(id: string | null): Promise<void> {
		this.detach();
		this.usage = EMPTY_USAGE;
		this.error = undefined;
		this.status = "";
		if (id) {
			const record = await this.deps.sessions.load(id);
			if (!record) throw new Error(`Session not found: ${id}`);
			this.session = record.meta;
			this.persistedCount = record.messages.length;
			await this.buildAgent(record.messages);
		} else {
			const model = this.deps.registry.getActiveModel();
			this.session = await this.deps.sessions.create("New chat", { provider: model?.provider, modelId: model?.id });
			this.persistedCount = 0;
			await this.buildAgent([]);
		}
		this.notify();
	}

	async renameSession(title: string): Promise<void> {
		if (!this.session) return;
		await this.deps.sessions.rename(this.session.id, title);
		this.session = { ...this.session, title };
		this.notify();
	}

	async forkAt(messageIndex: number): Promise<void> {
		if (!this.session) return;
		const meta = await this.deps.sessions.fork(this.session.id, messageIndex, `${this.session.title} (branch)`);
		await this.openSession(meta.id);
	}

	private async buildAgent(messages: AgentMessage[]): Promise<void> {
		const settings = this.deps.getSettings();
		const model = this.deps.registry.getActiveModel();
		if (!model) throw new Error("No model configured. Add a provider and model in settings.");
		this.skills = settings.skillsEnabled ? await this.deps.skills.index() : [];
		const systemPrompt = await buildSystemPrompt({
			app: this.deps.app,
			settings,
			skills: this.skills,
			activeNotePath: this.activeNotePath(),
		});

		const services = {
			app: this.deps.app,
			fs: this.deps.fs,
			permissions: this.deps.permissions,
			skills: this.deps.skills,
			changes: this.deps.changes,
			settings: this.deps.getSettings,
		};

		this.agent = new Agent({
			streamFn: this.deps.registry.createStreamFn(),
			initialState: {
				systemPrompt,
				model: model as Model<Api>,
				thinkingLevel: settings.thinkingLevel,
				tools: createToolSet(services, settings.disabledTools),
				messages: messages.filter((message) => message.role !== "system"),
			},
			getApiKey: (providerId) => this.deps.getSettings().ephemeralKeys[providerId] ?? this.deps.registry.apiKeyFor(providerId),
			sessionId: this.session?.id,
			toolExecution: "sequential",
			transformContext: async (contextMessages) => {
				const result = compactMessages(contextMessages, settings);
				if (result.removed > 0) this.setStatus(result.note ?? "");
				return result.messages;
			},
		});
		this.unsubscribe = this.agent.subscribe((event) => this.handleEvent(event));
	}

	private activeNotePath(): string | undefined {
		const file = this.deps.app.workspace.getActiveFile();
		return file?.extension === "md" ? file.path : undefined;
	}

	private async handleEvent(event: AgentEvent): Promise<void> {
		if (event.type === "message_end" || event.type === "turn_end") await this.persistNew();
		if (event.type === "agent_end") {
			this.streaming = false;
			await this.persistNew();
			const last = this.agent?.state.messages[this.agent.state.messages.length - 1];
			if (last?.role === "assistant") this.usage = addUsage(this.usage, (last as { usage?: Usage }).usage);
		}
		if (event.type === "tool_execution_start") this.setStatus(`Running ${event.toolName}…`);
		if (event.type === "tool_execution_end") this.setStatus("");
		this.notify();
	}

	private async persistNew(): Promise<void> {
		if (!this.agent || !this.session) return;
		const messages = this.agent.state.messages.filter((message) => message.role !== "system");
		if (messages.length <= this.persistedCount) return;
		const delta = messages.slice(this.persistedCount);
		this.persistedCount = messages.length;
		await this.deps.sessions.append(this.session.id, delta);
		const firstUser = messages.find((message) => message.role === "user");
		if (firstUser && this.session.title === "New chat") {
			const title = deriveTitle(firstUser);
			await this.deps.sessions.rename(this.session.id, title);
			this.session = { ...this.session, title };
		}
	}

	async send(text: string, attachments: ImageContent[] = []): Promise<void> {
		const trimmed = text.trim();
		if (!trimmed && attachments.length === 0) return;
		if (!this.agent) {
			try {
				await this.ensureSession();
			} catch (error) {
				this.error = error instanceof Error ? error.message : String(error);
				this.notify();
				return;
			}
		}
		if (!this.agent) {
			this.error = "No agent available. Configure a model first.";
			this.notify();
			return;
		}
		this.error = undefined;
		this.streaming = true;
		this.notify();
		try {
			await this.agent.prompt(trimmed, attachments.length ? attachments : undefined);
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.streaming = false;
			this.notify();
		}
	}

	async regenerate(): Promise<void> {
		if (!this.session) await this.ensureSession();
		const current = this.agent?.state.messages.filter((message) => message.role !== "system") ?? [];
		const trimmed = [...current];
		while (trimmed.length > 0 && (trimmed[trimmed.length - 1].role === "assistant" || trimmed[trimmed.length - 1].role === "toolResult")) {
			trimmed.pop();
		}
		if (trimmed.length === 0) return;
		await this.buildAgent(trimmed);
		this.persistedCount = trimmed.length;
		if (this.session) await this.deps.sessions.rewrite(this.session.id, trimmed);
		this.streaming = true;
		this.notify();
		try {
			await this.agent?.continue();
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.streaming = false;
			this.notify();
		}
	}

	abort(): void {
		this.agent?.abort();
		this.streaming = false;
		this.setStatus("Stopped.");
	}

	async undoLastChange(): Promise<string> {
		const change = await this.deps.backups.undo();
		return change ? `Restored ${change.path}.` : "Nothing to undo.";
	}

	dispose(): void {
		this.detach();
		this.listeners.clear();
	}

	private detach(): void {
		this.unsubscribe?.();
		this.unsubscribe = null;
		this.agent?.abort();
		this.agent = null;
	}

	estimatedContextTokens(): number {
		const messages = this.agent?.state.messages ?? [];
		return messages.reduce((total, message) => total + estimateTokens(JSON.stringify(message)), 0);
	}
}
