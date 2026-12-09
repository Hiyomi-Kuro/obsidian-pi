/**
 * Minimal stand-in for the `obsidian` module during unit tests.
 * Only the surface the plugin imports at module load time is provided.
 */

export class TFile {
	path: string;
	extension: string;
	stat = { size: 0, ctime: 0, mtime: 0 };
	constructor(path: string) {
		this.path = path;
		this.extension = path.split(".").pop() ?? "";
	}
}

export class TFolder {
	path: string;
	children: unknown[] = [];
	constructor(path: string) {
		this.path = path;
	}
}

export class MarkdownView {
	app: unknown;
	file: TFile | null = null;
	view: unknown;
	editor = {
		getValue: () => "",
		getSelection: () => "",
		getCursor: () => ({ line: 0, ch: 0 }),
		replaceSelection: () => {},
		replaceRange: () => {},
	};
	save = async () => {};
}

export class ItemView {
	app: unknown;
	containerEl = {} as HTMLElement;
	contentEl = {} as HTMLElement;
	constructor(_leaf?: unknown) {}
}

export class Modal {
	app: unknown;
	contentEl = {} as HTMLElement;
	constructor(app?: unknown) {
		this.app = app;
	}
}

export class Plugin {
	app: unknown;
	manifest = { id: "obsidian-pi" };
	constructor(app?: unknown) {
		this.app = app;
	}
}

export class PluginSettingTab {
	app: unknown;
	plugin: unknown;
	containerEl = {} as HTMLElement;
	constructor(app: unknown, plugin: unknown) {
		this.app = app;
		this.plugin = plugin;
	}
}

export class Setting {
	constructor(_el?: unknown) {}
}

export class Notice {
	constructor(_message?: string, _timeout?: number) {}
}

export class WorkspaceLeaf {}
export class App {}

export function normalizePath(path: string): string {
	return path.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

export { parse as parseYaml, stringify as stringifyYaml } from "yaml";

export function requestUrl(): Promise<never> {
	return Promise.reject(new Error("requestUrl is not used in unit tests"));
}
