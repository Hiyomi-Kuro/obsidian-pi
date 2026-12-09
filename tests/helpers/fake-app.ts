import type { App } from "obsidian";

interface StatLike {
	size: number;
	ctime: number;
	mtime: number;
	type: "file" | "folder";
}

/** In-memory vault adapter with just enough surface for the plugin's tests. */
export class FakeAdapter {
	files = new Map<string, string>();
	folders = new Set<string>([""]);

	private ensureParents(path: string): void {
		const parts = path.split("/");
		parts.pop();
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			this.folders.add(current);
		}
	}

	async exists(path: string): Promise<boolean> {
		return this.files.has(path) || this.folders.has(path);
	}

	async stat(path: string): Promise<StatLike | null> {
		if (this.files.has(path)) {
			const content = this.files.get(path) as string;
			return { size: content.length, ctime: 0, mtime: 0, type: "file" };
		}
		if (this.folders.has(path)) return { size: 0, ctime: 0, mtime: 0, type: "folder" };
		return null;
	}

	async read(path: string): Promise<string> {
		if (!this.files.has(path)) throw new Error(`ENOENT: ${path}`);
		return this.files.get(path) as string;
	}

	async write(path: string, content: string): Promise<void> {
		this.ensureParents(path);
		this.files.set(path, content);
	}

	async append(path: string, content: string): Promise<void> {
		this.files.set(path, (this.files.get(path) ?? "") + content);
	}

	async mkdir(path: string): Promise<void> {
		const parts = path.split("/");
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			this.folders.add(current);
		}
	}

	async rename(from: string, to: string): Promise<void> {
		const content = this.files.get(from);
		if (content === undefined) throw new Error(`ENOENT: ${from}`);
		this.files.delete(from);
		this.files.set(to, content);
		this.ensureParents(to);
	}

	async remove(path: string): Promise<void> {
		this.files.delete(path);
	}

	async list(path: string): Promise<{ files: string[]; folders: string[] }> {
		const prefix = path ? `${path}/` : "";
		const files: string[] = [];
		const folders = new Set<string>();
		for (const file of this.files.keys()) {
			if (!file.startsWith(prefix)) continue;
			const rest = file.slice(prefix.length);
			if (!rest) continue;
			if (!rest.includes("/")) files.push(file);
		}
		for (const folder of this.folders) {
			if (folder === path || !folder.startsWith(prefix)) continue;
			const rest = folder.slice(prefix.length);
			if (rest && !rest.includes("/")) folders.add(folder);
		}
		return { files: files.sort(), folders: [...folders].sort() };
	}
}

export interface FakeAppOptions {
	configDir?: string;
	files?: Record<string, string>;
	metadata?: Record<string, unknown>;
}

/** Fake `App` with the parts of Vault/MetadataCache/FileManager the tools use. */
export function createFakeApp(options: FakeAppOptions = {}): { app: App; adapter: FakeAdapter } {
	const adapter = new FakeAdapter();
	for (const [path, content] of Object.entries(options.files ?? {})) {
		void adapter.write(path, content);
	}
	const vault = {
		configDir: options.configDir ?? ".obsidian",
		adapter,
		getName: () => "Test Vault",
		getAbstractFileByPath: (path: string) => {
			if (adapter.files.has(path)) return { path, extension: path.split(".").pop() ?? "", stat: { size: 0, ctime: 0, mtime: 0 } };
			if (adapter.folders.has(path)) return { path, children: [] };
			return null;
		},
		read: async (file: { path: string }) => adapter.read(file.path),
		modify: async (file: { path: string }, content: string) => adapter.write(file.path, content),
		cachedRead: async (file: { path: string }) => adapter.read(file.path),
		create: async (path: string, content: string) => adapter.write(path, content),
		append: async (file: { path: string }, content: string) => adapter.append(file.path, content),
		trash: async (file: { path: string }) => adapter.remove(file.path),
		getMarkdownFiles: () =>
			[...adapter.files.keys()].filter((path) => path.endsWith(".md")).map((path) => ({ path, extension: "md", stat: { mtime: 0 } })),
		getFiles: () => [...adapter.files.keys()].map((path) => ({ path })),
	};
	const metadataCache = {
		getFileCache: (file: { path: string }) => (options.metadata?.[file.path] as never) ?? null,
		getFirstLinkpathDest: () => null,
		resolvedLinks: {},
		unresolvedLinks: {},
	};
	const fileManager = {
		processFrontMatter: async () => {},
	};
	const workspace = {
		getActiveViewOfType: () => null,
		getLeavesOfType: () => [],
		getActiveFile: () => null,
	};
	return { app: { vault, metadataCache, fileManager, workspace } as unknown as App, adapter };
}
