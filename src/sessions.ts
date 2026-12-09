import type { App } from "obsidian";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { toFolderPath, toVaultPath } from "./core";

export interface SessionMeta {
	id: string;
	title: string;
	createdAt: number;
	updatedAt: number;
	provider?: string;
	modelId?: string;
	parentId?: string;
	/** Id/index of the message this session was forked from. */
	forkPoint?: number;
	messageCount: number;
}

export interface SessionRecord {
	meta: SessionMeta;
	messages: AgentMessage[];
}

interface Header {
	type: "session";
	version: 1;
	meta: SessionMeta;
}

interface MessageLine {
	type: "message";
	id: number;
	message: AgentMessage;
}

/**
 * Append-only JSONL sessions under `<dataDir>/sessions/<id>.jsonl`.
 *
 * Header line + one message per line. Forking copies a prefix into a new file
 * and records `parentId`/`forkPoint`, so the session tree survives without
 * rewriting history.
 */
export class SessionStore {
	constructor(
		private readonly app: App,
		private readonly getDataDir: () => string,
	) {}

	private folder(): string {
		return `${toFolderPath(this.getDataDir())}/sessions`;
	}

	pathFor(id: string): string {
		return toVaultPath(`${this.folder()}/${id}.jsonl`);
	}

	private async ensureFolder(): Promise<void> {
		const folder = this.folder();
		if (!(await this.app.vault.adapter.exists(folder))) await this.app.vault.adapter.mkdir(folder);
	}

	async list(): Promise<SessionMeta[]> {
		await this.ensureFolder();
		const listing = await this.app.vault.adapter.list(this.folder());
		const metas: SessionMeta[] = [];
		for (const file of listing.files) {
			if (!file.endsWith(".jsonl")) continue;
			const meta = await this.readMeta(file);
			if (meta) metas.push(meta);
		}
		return metas.sort((a, b) => b.updatedAt - a.updatedAt);
	}

	private async readMeta(path: string): Promise<SessionMeta | null> {
		try {
			const text = await this.app.vault.adapter.read(path);
			const first = text.split("\n", 1)[0];
			if (!first) return null;
			const header = JSON.parse(first) as Header;
			if (header.type !== "session" || !header.meta) return null;
			const messageCount = text.split("\n").filter((line) => line.trim()).length - 1;
			return { ...header.meta, messageCount: Math.max(0, messageCount) };
		} catch {
			return null;
		}
	}

	async create(title: string, options: Partial<SessionMeta> = {}): Promise<SessionMeta> {
		await this.ensureFolder();
		const now = Date.now();
		const meta: SessionMeta = {
			id: `session-${new Date(now).toISOString().replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}`,
			title,
			createdAt: now,
			updatedAt: now,
			messageCount: 0,
			...options,
		};
		const header: Header = { type: "session", version: 1, meta };
		await this.app.vault.adapter.write(this.pathFor(meta.id), `${JSON.stringify(header)}\n`);
		return meta;
	}

	async load(id: string): Promise<SessionRecord | null> {
		const path = this.pathFor(id);
		if (!(await this.app.vault.adapter.exists(path))) return null;
		const text = await this.app.vault.adapter.read(path);
		let meta: SessionMeta | null = null;
		const messages: AgentMessage[] = [];
		for (const line of text.split("\n")) {
			if (!line.trim()) continue;
			try {
				const parsed = JSON.parse(line) as Header | MessageLine;
				if (parsed.type === "session") meta = parsed.meta;
				else if (parsed.type === "message" && parsed.message) messages.push(parsed.message);
			} catch {
				// A torn line after a crash is skipped; earlier messages survive.
			}
		}
		if (!meta) return null;
		return { meta: { ...meta, messageCount: messages.length }, messages };
	}

	async append(id: string, messages: AgentMessage[]): Promise<void> {
		const usable = messages.filter((message) => ["user", "assistant", "toolResult"].includes(message.role));
		if (usable.length === 0) return;
		const path = this.pathFor(id);
		if (!(await this.app.vault.adapter.exists(path))) await this.ensureFolder();
		const existing = (await this.app.vault.adapter.exists(path)) ? await this.app.vault.adapter.read(path) : "";
		const count = existing.split("\n").filter((line) => line.trim()).length;
		const lines = usable.map((message, index) => JSON.stringify({ type: "message", id: count + index, message } satisfies MessageLine));
		await this.app.vault.adapter.append(path, `${existing ? "\n" : ""}${lines.join("\n")}`);
	}

	async rewrite(id: string, messages: AgentMessage[]): Promise<void> {
		const record = await this.load(id);
		if (!record) throw new Error(`Session not found: ${id}`);
		const meta: SessionMeta = { ...record.meta, updatedAt: Date.now(), messageCount: messages.length };
		const header: Header = { type: "session", version: 1, meta };
		const lines = [
			JSON.stringify(header),
			...messages
				.filter((message) => message.role !== "system")
				.map((message, index) => JSON.stringify({ type: "message", id: index, message } satisfies MessageLine)),
		];
		await this.app.vault.adapter.write(this.pathFor(id), lines.join("\n"));
	}

	async rename(id: string, title: string): Promise<void> {
		const record = await this.load(id);
		if (!record) throw new Error(`Session not found: ${id}`);
		const meta: SessionMeta = { ...record.meta, title: title.slice(0, 120), updatedAt: Date.now(), messageCount: record.messages.length };
		const header: Header = { type: "session", version: 1, meta };
		const lines = [JSON.stringify(header), ...(await this.messageLines(id))];
		await this.app.vault.adapter.write(this.pathFor(id), lines.join("\n"));
	}

	private async messageLines(id: string): Promise<string[]> {
		const text = await this.app.vault.adapter.read(this.pathFor(id));
		return text.split("\n").filter((line) => line.trim()).slice(1);
	}

	async remove(id: string): Promise<void> {
		const path = this.pathFor(id);
		if (await this.app.vault.adapter.exists(path)) await this.app.vault.adapter.remove(path);
	}

	async fork(id: string, forkPoint: number, title: string): Promise<SessionMeta> {
		const record = await this.load(id);
		if (!record) throw new Error(`Session not found: ${id}`);
		const cut = Math.max(0, Math.min(Math.floor(forkPoint), record.messages.length));
		const meta = await this.create(title, {
			provider: record.meta.provider,
			modelId: record.meta.modelId,
			parentId: id,
			forkPoint: cut,
		});
		await this.append(meta.id, record.messages.slice(0, cut));
		return meta;
	}

	async exportMarkdown(id: string): Promise<string> {
		const record = await this.load(id);
		if (!record) throw new Error(`Session not found: ${id}`);
		const lines = [`# ${record.meta.title}`, "", `_Exported ${new Date().toISOString()}_`, ""];
		for (const message of record.messages) {
			const text = messageText(message);
			if (message.role === "user") lines.push("## User", "", text, "");
			else if (message.role === "assistant") lines.push("## Assistant", "", text, "");
			else if (message.role === "toolResult") {
				lines.push(`> tool \`${(message as { toolName?: string }).toolName ?? "tool"}\`${(message as { isError?: boolean }).isError ? " (error)" : ""}`, "", "```", text.slice(0, 2000), "```", "");
			}
		}
		return lines.join("\n");
	}
}

export function messageText(message: AgentMessage): string {
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => {
			if (!part || typeof part !== "object") return "";
			const block = part as { type?: string; text?: string; thinking?: string; name?: string };
			if (block.type === "text") return block.text ?? "";
			if (block.type === "thinking") return `[thinking] ${block.thinking ?? ""}`;
			if (block.type === "toolCall") return `[tool] ${block.name ?? ""}`;
			return "";
		})
		.filter(Boolean)
		.join("\n")
		.trim();
}

export function deriveTitle(message: AgentMessage): string {
	const text = messageText(message).replace(/\s+/g, " ").trim();
	return text.length > 60 ? `${text.slice(0, 57)}…` : text || "New chat";
}
