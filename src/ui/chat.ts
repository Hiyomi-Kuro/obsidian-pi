import { ItemView, MarkdownRenderer, Modal, Notice, Setting, type WorkspaceLeaf } from "obsidian";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AgentController, AgentSnapshot } from "../agent";
import type { PermissionManager, PermissionRequest } from "../core";
import type { SessionStore } from "../sessions";
import { messageText } from "../sessions";
import type { PiSettings } from "../types";

export const VIEW_TYPE_PI_CHAT = "obsidian-pi-chat";

export interface ChatViewDeps {
	controller: AgentController;
	sessions: SessionStore;
	permissions: PermissionManager;
	getSettings: () => PiSettings;
	openSettings: () => void;
}

/** Chat view: single column, fixed composer, rendered markdown. */
export class PiChatView extends ItemView {
	private deps: ChatViewDeps;
	private unsubscribe: (() => void) | null = null;
	private messagesEl!: HTMLElement;
	private inputEl!: HTMLTextAreaElement;
	private statusEl!: HTMLElement;
	private titleEl!: HTMLElement;
	private sendButton!: HTMLButtonElement;
	private stopButton!: HTMLButtonElement;
	private signature = "";
	private pending = false;

	constructor(leaf: WorkspaceLeaf, deps: ChatViewDeps) {
		super(leaf);
		this.deps = deps;
	}

	getViewType(): string {
		return VIEW_TYPE_PI_CHAT;
	}

	getDisplayText(): string {
		return "Obsidian Pi";
	}

	getIcon(): string {
		return "sparkles";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("pi-chat");

		const header = root.createDiv({ cls: "pi-header" });
		const titles = header.createDiv({ cls: "pi-header-titles" });
		this.titleEl = titles.createDiv({ cls: "pi-title", text: "Obsidian Pi" });
		this.statusEl = titles.createDiv({ cls: "pi-status" });
		const actions = header.createDiv({ cls: "pi-header-actions" });
		this.iconButton(actions, "☰", "Sessions", () => void this.showSessions());
		this.iconButton(actions, "+", "New chat", () => void this.deps.controller.openSession(null));
		this.iconButton(actions, "⚙", "Settings", () => this.deps.openSettings());

		this.messagesEl = root.createDiv({ cls: "pi-messages" });
		this.messagesEl.addEventListener("scroll", () => {
			const el = this.messagesEl;
			this.stick = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
		});

		const composer = root.createDiv({ cls: "pi-composer" });
		this.inputEl = composer.createEl("textarea", {
			cls: "pi-input",
			attr: { placeholder: "Ask Pi to read, search or edit your notes…", rows: "2" },
		});
		this.inputEl.addEventListener("keydown", (event) => {
			if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				void this.submit();
			}
		});
		const row = composer.createDiv({ cls: "pi-composer-row" });
		this.stopButton = row.createEl("button", { cls: "pi-stop", text: "Stop" });
		this.stopButton.addEventListener("click", () => this.deps.controller.abort());
		this.sendButton = row.createEl("button", { cls: "mod-cta pi-send", text: "Send" });
		this.sendButton.addEventListener("click", () => void this.submit());

		this.deps.permissions.setApprovalHandler((request) => this.confirm(request));
		this.unsubscribe = this.deps.controller.subscribe((snapshot) => this.render(snapshot));
	}

	private stick = true;

	async onClose(): Promise<void> {
		this.unsubscribe?.();
		this.deps.permissions.setApprovalHandler(null);
	}

	private iconButton(parent: HTMLElement, label: string, aria: string, onClick: () => void): void {
		const button = parent.createEl("button", { cls: "clickable-icon pi-icon", text: label });
		button.setAttr("aria-label", aria);
		button.addEventListener("click", onClick);
	}

	private render(snapshot: AgentSnapshot): void {
		this.titleEl.setText(snapshot.sessionTitle);
		this.statusEl.setText([snapshot.modelLabel, snapshot.isStreaming ? "working…" : snapshot.status, snapshot.usage.totalTokens > 0 ? `${snapshot.usage.totalTokens} tok` : ""].filter(Boolean).join(" · "));
		this.stopButton.toggle(!snapshot.isStreaming);
		this.stopButton.setAttr("style", snapshot.isStreaming ? "" : "display:none");
		this.sendButton.disabled = snapshot.isStreaming;

		const messages = snapshot.messages.filter((message) => message.role !== "system");
		const streaming = snapshot.streamingMessage;
		const signature = `${messages.length}:${streaming ? JSON.stringify(streaming).length : 0}:${snapshot.error ?? ""}`;
		if (signature !== this.signature) {
			this.signature = signature;
			this.messagesEl.empty();
			for (const message of messages) this.renderMessage(message);
			if (streaming) this.renderMessage(streaming);
			if (snapshot.error) this.messagesEl.createDiv({ cls: "pi-error", text: snapshot.error });
		}
		if (this.stick) this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
	}

	private renderMessage(message: AgentMessage): void {
		if (message.role === "user") {
			const row = this.messagesEl.createDiv({ cls: "pi-msg pi-msg-user" });
			row.createDiv({ cls: "pi-bubble", text: messageText(message) });
			return;
		}
		if (message.role === "toolResult") {
			if (!this.deps.getSettings().showToolDetails) return;
			const typed = message as { toolName?: string; isError?: boolean };
			const details = this.messagesEl.createEl("details", { cls: typed.isError ? "pi-tool pi-tool-error" : "pi-tool" });
			details.createEl("summary", { text: `${typed.toolName ?? "tool"}${typed.isError ? " · error" : ""}` });
			details.createEl("pre", { text: messageText(message).slice(0, 4000) });
			return;
		}
		if (message.role !== "assistant") return;
		const row = this.messagesEl.createDiv({ cls: "pi-msg pi-msg-assistant" });
		const content = (message as { content?: unknown }).content;
		for (const block of Array.isArray(content) ? content : []) {
			if (!block || typeof block !== "object") continue;
			const typed = block as { type?: string; text?: string; thinking?: string; name?: string };
			if (typed.type === "thinking" && typed.thinking) {
				if (!this.deps.getSettings().showThinking) continue;
				const details = row.createEl("details", { cls: "pi-thinking" });
				details.createEl("summary", { text: "Thinking" });
				details.createEl("div", { text: typed.thinking });
			} else if (typed.type === "toolCall") {
				row.createDiv({ cls: "pi-tool-call", text: `→ ${typed.name ?? "tool"}` });
			} else if (typed.type === "text" && typed.text) {
				const md = row.createDiv({ cls: "pi-markdown" });
				void MarkdownRenderer.render(this.app, typed.text, md, "", this);
			}
		}
	}

	private async submit(): Promise<void> {
		if (this.pending) return;
		const text = this.inputEl.value.trim();
		if (!text) return;
		this.pending = true;
		this.inputEl.value = "";
		this.stick = true;
		try {
			await this.deps.controller.send(text);
		} finally {
			this.pending = false;
		}
	}

	private async showSessions(): Promise<void> {
		const sessions = await this.deps.sessions.list();
		new SessionModal(this.app, sessions, {
			open: (id) => this.deps.controller.openSession(id),
			remove: async (id) => {
				await this.deps.sessions.remove(id);
				new Notice("Session deleted.");
				await this.deps.controller.openSession(null);
			},
		}).open();
	}

	private confirm(request: PermissionRequest): Promise<boolean> {
		return new Promise((resolve) => new ApprovalModal(this.app, request, resolve).open());
	}
}

/** Confirmation dialog for mutating tools. */
export class ApprovalModal extends Modal {
	constructor(
		app: import("obsidian").App,
		private readonly request: PermissionRequest,
		private readonly resolve: (allowed: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h3", { text: `Allow ${this.request.tool}?` });
		contentEl.createEl("p", { text: this.request.summary });
		if (this.request.path) contentEl.createEl("div", { cls: "pi-modal-path", text: this.request.path });
		if (this.request.preview) contentEl.createEl("pre", { cls: "pi-modal-preview", text: this.request.preview.slice(0, 12000) });
		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Deny").onClick(() => this.finish(false)))
			.addButton((button) => button.setButtonText("Allow").setCta().onClick(() => this.finish(true)));
	}

	private finish(allowed: boolean): void {
		this.resolve(allowed);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export class SessionModal extends Modal {
	constructor(
		app: import("obsidian").App,
		private readonly sessions: { id: string; title: string; updatedAt: number; messageCount: number }[],
		private readonly actions: { open: (id: string) => Promise<void> | void; remove: (id: string) => Promise<void> | void },
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("h3", { text: "Sessions" });
		if (this.sessions.length === 0) {
			contentEl.createEl("p", { text: "No saved sessions yet." });
			return;
		}
		const list = contentEl.createDiv({ cls: "pi-session-list" });
		for (const session of this.sessions) {
			const row = list.createDiv({ cls: "pi-session-row" });
			const main = row.createDiv({ cls: "pi-session-main" });
			main.createDiv({ cls: "pi-session-title", text: session.title });
			main.createDiv({ cls: "pi-session-meta", text: `${session.messageCount} messages · ${new Date(session.updatedAt).toLocaleString()}` });
			main.addEventListener("click", () => {
				void Promise.resolve(this.actions.open(session.id)).then(() => this.close());
			});
			const remove = row.createEl("button", { cls: "pi-session-delete", text: "×" });
			remove.addEventListener("click", (event) => {
				event.stopPropagation();
				void Promise.resolve(this.actions.remove(session.id)).then(() => row.remove());
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
