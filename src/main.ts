import { Notice, Plugin, type WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, normalizeSettings, type PiSettings } from "./types";
import { ChangeJournal, createToolSet, type ToolServices } from "./tools";
import {
	PermissionManager,
	VaultFs,
	createNetworkFetch,
	getRequestLog,
} from "./core";
import { ProviderRegistry } from "./providers/registry";
import { SessionStore } from "./sessions";
import { SkillLoader } from "./skills";
import { AgentController, BackupService } from "./agent";
import { PiChatView, VIEW_TYPE_PI_CHAT } from "./ui/chat";
import { PiSettingTab } from "./ui/settings";

export default class PiPlugin extends Plugin {
	settings: PiSettings = { ...DEFAULT_SETTINGS };
	fs!: VaultFs;
	permissions!: PermissionManager;
	changes!: ChangeJournal;
	backups!: BackupService;
	sessions!: SessionStore;
	skills!: SkillLoader;
	registry!: ProviderRegistry;
	controller!: AgentController;

	private fetches = new Map<string, typeof fetch>();

	async onload(): Promise<void> {
		await this.loadSettings();
		this.buildCore();
		this.registerView(VIEW_TYPE_PI_CHAT, (leaf: WorkspaceLeaf) => new PiChatView(leaf, this.chatDeps()));
		this.addRibbonIcon("sparkles", "Open Obsidian Pi", () => void this.openChat());
		this.registerCommands();
		this.addSettingTab(new PiSettingTab(this.app, this, this.registry, () => this.toolServices()));
		this.app.workspace.onLayoutReady(() => {
			if (this.settings.activeProviderId && this.settings.activeModelId) {
				void this.controller.ensureSession().catch((error) => console.warn("[obsidian-pi]", error));
			}
		});
	}

	onunload(): void {
		this.controller?.dispose();
	}

	private buildCore(): void {
		this.fs = new VaultFs(this.app, () => ({
			configDir: this.app.vault.configDir,
			extra: [`${this.app.vault.configDir}/plugins/obsidian-pi`],
		}));
		this.changes = new ChangeJournal();
		this.backups = new BackupService(this.app, () => this.settings);
		this.permissions = new PermissionManager(
			() => ({
				mode: this.settings.permissionMode,
				readableFolders: this.settings.readableFolders,
				writableFolders: this.settings.writeAllowlist,
				protection: { configDir: this.app.vault.configDir, extra: [`${this.app.vault.configDir}/plugins/obsidian-pi`] },
			}),
			(message) => new Notice(message),
		);
		this.sessions = new SessionStore(this.app, () => this.settings.dataDir);
		this.skills = new SkillLoader(this.app, () => this.settings.dataDir);
		this.registry = new ProviderRegistry(
			() => this.settings,
			(providerId) => this.fetchFor(providerId),
		);
		this.controller = new AgentController({
			app: this.app,
			getSettings: () => this.settings,
			registry: this.registry,
			sessions: this.sessions,
			skills: this.skills,
			permissions: this.permissions,
			backups: this.backups,
			changes: this.changes,
			fs: this.fs,
		});
	}

	toolServices(): ToolServices {
		return {
			app: this.app,
			fs: this.fs,
			permissions: this.permissions,
			skills: this.skills,
			changes: this.changes,
			settings: () => this.settings,
		};
	}

	/** Cached fetch wrapper per provider, honouring its transport setting. */
	fetchFor(providerId: string): typeof fetch {
		const cached = this.fetches.get(providerId);
		if (cached) return cached;
		const provider = this.settings.providers.find((entry) => entry.id === providerId);
		const fetchImpl = createNetworkFetch(this.app, provider?.network ?? "auto");
		this.fetches.set(providerId, fetchImpl);
		return fetchImpl;
	}

	private chatDeps() {
		return {
			controller: this.controller,
			sessions: this.sessions,
			permissions: this.permissions,
			getSettings: () => this.settings,
			openSettings: () => this.openSettings(),
		};
	}

	openSettings(): void {
		const setting = (this.app as unknown as { setting?: { open: () => void; openTabById: (id: string) => void } }).setting;
		setting?.open();
		setting?.openTabById(this.manifest.id);
	}

	async openChat(): Promise<void> {
		let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(VIEW_TYPE_PI_CHAT)[0] ?? null;
		if (!leaf) {
			leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
			await leaf.setViewState({ type: VIEW_TYPE_PI_CHAT, active: true });
		}
		await this.app.workspace.revealLeaf(leaf);
	}

	private registerCommands(): void {
		this.addCommand({ id: "open-chat", name: "Open chat", callback: () => void this.openChat() });
		this.addCommand({
			id: "new-session",
			name: "New session",
			callback: async () => {
				await this.controller.openSession(null);
				await this.openChat();
			},
		});
		this.addCommand({
			id: "undo-last-change",
			name: "Undo last agent change",
			callback: async () => new Notice(await this.controller.undoLastChange()),
		});
		this.addCommand({
			id: "reload-skills",
			name: "Reload skills",
			callback: async () => {
				this.skills.invalidate();
				const skills = await this.skills.index();
				new Notice(`Loaded ${skills.length} skill(s).`);
			},
		});
		this.addCommand({
			id: "diagnostics",
			name: "Show diagnostics",
			callback: () => {
				const log = getRequestLog();
				new Notice(
					log.length === 0
						? "No requests yet."
						: log
								.slice(-5)
								.map((entry) => `${entry.transport} ${entry.status ?? entry.error ?? ""} ${entry.method} ${entry.url}`)
								.join("\n"),
					10000,
				);
			},
		});
	}

	async loadSettings(): Promise<void> {
		const data = (await this.loadData()) as Partial<PiSettings> | null;
		this.settings = normalizeSettings(data ?? null);
	}

	async saveSettings(): Promise<void> {
		this.settings = normalizeSettings(this.settings);
		this.fetches.clear();
		await this.saveData(this.settings);
		this.registry.rebuild();
	}

	/** Used by the settings tab to preview tool metadata without a running agent. */
	debugTools(): string[] {
		return createToolSet(this.toolServices()).map((tool) => tool.name);
	}
}
