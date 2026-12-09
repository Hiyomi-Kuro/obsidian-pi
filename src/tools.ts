import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { MarkdownView, TFile, parseYaml, stringifyYaml, type App } from "obsidian";
import { VaultFs } from "./vault";
import {
	PermissionManager,
	baseName,
	extensionOf,
	globToRegExp,
	isTextFile,
	isUnder,
	parentOf,
	splitPropertyPath,
	toFolderPath,
	toVaultPath,
} from "./core";
import type { PiSettings } from "./types";
import type { SkillLoader } from "./skills";
import { countOccurrences, diffPreview, truncateMiddle } from "./util";

export interface ChangeEntry {
	id: string;
	path: string;
	before: string;
	after: string;
	at: number;
	tool: string;
}

/** Records text mutations so the UI can show a diff and offer undo. */
export class ChangeJournal {
	private entries: ChangeEntry[] = [];
	private counter = 0;

	record(path: string, before: string, after: string, tool: string): ChangeEntry {
		const entry: ChangeEntry = { id: `change-${Date.now()}-${this.counter++}`, path, before, after, at: Date.now(), tool };
		this.entries.push(entry);
		if (this.entries.length > 50) this.entries.shift();
		return entry;
	}

	last(): ChangeEntry | undefined {
		return this.entries[this.entries.length - 1];
	}

	pop(): ChangeEntry | undefined {
		return this.entries.pop();
	}

	all(): readonly ChangeEntry[] {
		return this.entries;
	}
}

export interface ToolServices {
	app: App;
	fs: VaultFs;
	permissions: PermissionManager;
	skills: SkillLoader;
	changes: ChangeJournal;
	settings: () => PiSettings;
}

/* ------------------------------------------------------------- helpers */

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const bool = (description: string) => ({ type: "boolean", description });

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
	type: "object",
	properties,
	required,
	additionalProperties: false,
});

function ok(text: string, details: Record<string, unknown> = {}): AgentToolResult<Record<string, unknown>> {
	return { content: [{ type: "text", text }], details };
}

function fail(error: unknown): AgentToolResult<Record<string, unknown>> {
	const message = error instanceof Error ? error.message : String(error);
	return { content: [{ type: "text", text: `Error: ${message}` }], details: { error: message }, isError: true };
}

function limitText(services: ToolServices, text: string): string {
	return truncateMiddle(text, services.settings().maxToolResultChars);
}

function requireNote(services: ToolServices, rawPath: string): TFile {
	const path = services.permissions.canRead(rawPath);
	const file = services.app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) throw new Error(`Note not found: ${path}`);
	return file;
}

function frontmatterOf(services: ToolServices, file: TFile): Record<string, unknown> {
	const cache = services.app.metadataCache.getFileCache(file);
	const copy: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(cache?.frontmatter ?? {})) if (key !== "position") copy[key] = value;
	return copy;
}

async function mutateFrontmatter(services: ToolServices, file: TFile, mutate: (frontmatter: Record<string, unknown>) => void): Promise<void> {
	await services.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => mutate(frontmatter));
}

/* -------------------------------------------------------------- vault */

export function createVaultTools(services: ToolServices): AgentTool[] {
	const { app, fs, permissions, changes } = services;

	const read: AgentTool = {
		name: "read",
		label: "Read file",
		description: "Read a vault text file. Paths are vault-relative. Use offset (1-based line) and limit for large files.",
		parameters: schema({ path: str("Vault-relative path"), offset: num("First line, 1-based"), limit: num("Maximum lines") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string; offset?: number; limit?: number };
			try {
				const path = permissions.canRead(p.path);
				const content = await fs.readText(path);
				const lines = content.split("\n");
				const start = Math.max(1, Math.floor(p.offset ?? 1));
				const end = p.limit === undefined ? lines.length : Math.min(lines.length, start - 1 + Math.floor(p.limit));
				const numbered = lines
					.slice(start - 1, end)
					.map((line, index) => `${start + index}\t${line}`)
					.join("\n");
				const suffix = end < lines.length ? `\n\n[lines ${start}-${end} of ${lines.length}]` : "";
				return ok(limitText(services, numbered + suffix), { path, lines: lines.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const write: AgentTool = {
		name: "write",
		label: "Write file",
		description: "Create or overwrite a vault file.",
		parameters: schema({ path: str("Vault-relative path"), content: str("Full content") }, ["path", "content"]),
		execute: async (_id, params) => {
			const p = params as { path: string; content: string };
			try {
				const path = permissions.assertWritable(p.path);
				const approved = await permissions.request({ tool: "write", risk: "write", path, summary: `Write ${path}`, preview: p.content.slice(0, 4000) });
				if (!approved) return fail("The user denied this write.");
				const before = (await fs.exists(path)) ? await fs.readText(path) : "";
				await fs.writeText(path, p.content);
				changes.record(path, before, p.content, "write");
				return ok(`Wrote ${path} (${p.content.length} characters).`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const append: AgentTool = {
		name: "append",
		label: "Append to file",
		description: "Append text to a vault file, creating it if missing.",
		parameters: schema({ path: str("Vault-relative path"), content: str("Text to append") }, ["path", "content"]),
		execute: async (_id, params) => {
			const p = params as { path: string; content: string };
			try {
				const path = permissions.assertWritable(p.path);
				const approved = await permissions.request({ tool: "append", risk: "write", path, summary: `Append to ${path}`, preview: p.content.slice(0, 4000) });
				if (!approved) return fail("The user denied this append.");
				const before = (await fs.exists(path)) ? await fs.readText(path) : "";
				await fs.appendText(path, p.content);
				changes.record(path, before, await fs.readText(path), "append");
				return ok(`Appended to ${path}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const edit: AgentTool = {
		name: "edit",
		label: "Edit file",
		description: "Apply exact replacements to a file. Each oldText must occur exactly once; all replacements apply atomically.",
		parameters: schema(
			{
				path: str("Vault-relative path"),
				edits: {
					type: "array",
					items: schema({ oldText: str("Text to find"), newText: str("Replacement") }, ["oldText", "newText"]),
				},
			},
			["path", "edits"],
		),
		execute: async (_id, params) => {
			const p = params as { path: string; edits: { oldText: string; newText: string }[] };
			try {
				const path = permissions.assertWritable(p.path);
				if (!Array.isArray(p.edits) || p.edits.length === 0) return fail("edits must contain at least one replacement.");
				const before = await fs.readText(path);
				let next = before;
				for (const [index, item] of p.edits.entries()) {
					if (!item.oldText) return fail(`Edit ${index + 1}: oldText is empty.`);
					const occurrences = countOccurrences(next, item.oldText);
					if (occurrences === 0) return fail(`Edit ${index + 1}: oldText was not found in ${path}.`);
					if (occurrences > 1) return fail(`Edit ${index + 1}: oldText occurs ${occurrences} times; add context to make it unique.`);
					next = next.replace(item.oldText, item.newText);
				}
				const approved = await permissions.request({
					tool: "edit",
					risk: "write",
					path,
					summary: `Edit ${path} (${p.edits.length} replacement${p.edits.length === 1 ? "" : "s"})`,
					preview: diffPreview(before, next),
				});
				if (!approved) return fail("The user denied this edit.");
				await fs.writeText(path, next);
				changes.record(path, before, next, "edit");
				return ok(`Applied ${p.edits.length} edit(s) to ${path}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const ls: AgentTool = {
		name: "ls",
		label: "List folder",
		description: "List files and folders in a vault folder.",
		parameters: schema({ path: str("Folder, empty for vault root"), recursive: bool("Walk subfolders") }),
		execute: async (_id, params) => {
			const p = params as { path?: string; recursive?: boolean };
			try {
				const listing = await fs.list(p.path, Boolean(p.recursive));
				const lines = [...listing.folders.map((entry) => `${entry}/`), ...listing.files];
				return ok(limitText(services, lines.join("\n") || "(empty folder)"), { files: listing.files.length, folders: listing.folders.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const find: AgentTool = {
		name: "find",
		label: "Find files",
		description: "Find files by glob (e.g. **/*meeting*.md) or path substring.",
		parameters: schema({ pattern: str("Glob or substring"), maxResults: num("Limit (default 100)") }, ["pattern"]),
		execute: async (_id, params) => {
			const p = params as { pattern: string; maxResults?: number };
			try {
				const listing = await fs.list("", true);
				const pattern = p.pattern.trim();
				const matcher = /[*?]/.test(pattern) ? globToRegExp(pattern) : null;
				const matches = listing.files.filter((file) =>
					matcher ? matcher.test(file) || matcher.test(baseName(file)) : file.toLowerCase().includes(pattern.toLowerCase()),
				);
				const limited = matches.slice(0, Math.max(1, p.maxResults ?? 100));
				const suffix = matches.length > limited.length ? `\n… ${matches.length - limited.length} more` : "";
				return ok(limitText(services, limited.join("\n") || "No files matched.") + suffix, { count: matches.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const grep: AgentTool = {
		name: "grep",
		label: "Search contents",
		description: "Search text files for a pattern; returns path:line: text. Set regex for regular expressions.",
		parameters: schema(
			{
				pattern: str("Pattern"),
				path: str("Folder to search; default whole vault"),
				caseSensitive: bool("Case sensitive"),
				regex: bool("Pattern is a regex"),
				maxMatches: num("Limit (default 80)"),
			},
			["pattern"],
		),
		execute: async (_id, params) => {
			const p = params as { pattern: string; path?: string; caseSensitive?: boolean; regex?: boolean; maxMatches?: number };
			try {
				const folder = toFolderPath(p.path);
				const listing = await fs.list(folder, true);
				const flags = p.caseSensitive ? "" : "i";
				let matcher: RegExp;
				try {
					matcher = p.regex ? new RegExp(p.pattern, flags) : new RegExp(p.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
				} catch (error) {
					return fail(`Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`);
				}
				const max = Math.max(1, p.maxMatches ?? 80);
				const results: string[] = [];
				let scanned = 0;
				for (const file of listing.files) {
					if (!isUnder(file, folder) || !isTextFile(file)) continue;
					let content: string;
					try {
						content = await fs.readText(file);
					} catch {
						continue;
					}
					scanned += 1;
					const lines = content.split("\n");
					for (let i = 0; i < lines.length && results.length < max; i += 1) {
						if (matcher.test(lines[i])) results.push(`${file}:${i + 1}: ${lines[i].trim().slice(0, 240)}`);
					}
					if (results.length >= max) break;
				}
				return ok(limitText(services, results.join("\n") || "No matches."), { matches: results.length, scanned });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const mkdir: AgentTool = {
		name: "mkdir",
		label: "Create folder",
		description: "Create a folder, including parents.",
		parameters: schema({ path: str("Folder path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const folder = toFolderPath(p.path);
				if (!folder) return fail("Folder path is empty.");
				permissions.assertWritable(folder);
				const approved = await permissions.request({ tool: "mkdir", risk: "write", path: folder, summary: `Create folder ${folder}` });
				if (!approved) return fail("The user denied this folder creation.");
				await fs.mkdir(folder);
				return ok(`Created ${folder}.`, { path: folder });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const moveLike = (name: "move" | "rename", label: string): AgentTool => ({
		name,
		label,
		description: `${label}: change a file or folder path inside the vault.`,
		parameters: schema({ from: str("Current path"), to: str("New path") }, ["from", "to"]),
		execute: async (_id, params) => {
			const p = params as { from: string; to: string };
			try {
				const from = permissions.assertWritable(p.from);
				const to = permissions.assertWritable(p.to);
				const approved = await permissions.request({ tool: name, risk: "write", path: to, summary: `${label} ${from} → ${to}` });
				if (!approved) return fail("The user denied this operation.");
				await fs.move(from, to);
				return ok(`Moved ${from} → ${to}.`, { from, to });
			} catch (error) {
				return fail(error);
			}
		},
	});

	const copy: AgentTool = {
		name: "copy",
		label: "Copy file",
		description: "Copy a text file to another path.",
		parameters: schema({ from: str("Source"), to: str("Destination") }, ["from", "to"]),
		execute: async (_id, params) => {
			const p = params as { from: string; to: string };
			try {
				const from = permissions.canRead(p.from);
				const to = permissions.assertWritable(p.to);
				const approved = await permissions.request({ tool: "copy", risk: "write", path: to, summary: `Copy ${from} → ${to}` });
				if (!approved) return fail("The user denied this copy.");
				const content = await fs.readText(from);
				await fs.writeText(to, content);
				changes.record(to, "", content, "copy");
				return ok(`Copied to ${to}.`, { to });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const trash: AgentTool = {
		name: "trash",
		label: "Delete to trash",
		description: "Move a file or folder to the trash. Always requires confirmation.",
		parameters: schema({ path: str("Path to remove") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const path = permissions.assertWritable(p.path);
				const approved = await permissions.request({ tool: "trash", risk: "delete", path, summary: `Move ${path} to trash` });
				if (!approved) return fail("The user denied this deletion.");
				await fs.remove(path);
				return ok(`Moved ${path} to trash.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const fileInfo: AgentTool = {
		name: "file_info",
		label: "File info",
		description: "Size, type and timestamps of a vault file or folder.",
		parameters: schema({ path: str("Path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const path = permissions.canRead(p.path);
				const stat = await fs.stat(path);
				if (!stat) return fail(`Nothing exists at ${path}.`);
				return ok(JSON.stringify({ path, name: baseName(path), extension: extensionOf(path), ...stat }, null, 2), { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	return [read, write, append, edit, ls, find, grep, mkdir, moveLike("move", "Move"), moveLike("rename", "Rename"), copy, trash, fileInfo];
}

/* ------------------------------------------------------------- editor */

export function createEditorTools(services: ToolServices): AgentTool[] {
	const { app, permissions, changes } = services;
	const activeView = () => app.workspace.getActiveViewOfType(MarkdownView);

	const activeNote: AgentTool = {
		name: "get_active_note",
		label: "Active note",
		description: "Path and optionally content/selection of the note open in the editor.",
		parameters: schema({ includeContent: bool("Include full content"), includeSelection: bool("Include selection") }),
		execute: async (_id, params) => {
			const p = params as { includeContent?: boolean; includeSelection?: boolean };
			const view = activeView();
			if (!view?.file) return fail("No Markdown note is active.");
			const parts = [`Active note: ${view.file.path}`];
			const details: Record<string, unknown> = { path: view.file.path };
			if (p.includeContent) parts.push("", "```markdown", view.editor.getValue(), "```");
			if (p.includeSelection) {
				const selection = view.editor.getSelection();
				details.selection = selection;
				parts.push("", "Selection:", selection || "(empty)");
			}
			return ok(limitText(services, parts.join("\n")), details);
		},
	};

	const selection: AgentTool = {
		name: "get_active_selection",
		label: "Active selection",
		description: "Selected text and its line range in the active editor.",
		parameters: schema({}),
		execute: async () => {
			const view = activeView();
			if (!view?.file) return fail("No Markdown note is active.");
			return ok(view.editor.getSelection() || "(nothing selected)", {
				path: view.file.path,
				from: view.editor.getCursor("from"),
				to: view.editor.getCursor("to"),
			});
		},
	};

	const cursor: AgentTool = {
		name: "get_cursor_position",
		label: "Cursor position",
		description: "Cursor line and column in the active editor.",
		parameters: schema({}),
		execute: async () => {
			const view = activeView();
			if (!view?.file) return fail("No Markdown note is active.");
			const pos = view.editor.getCursor();
			return ok(`Line ${pos.line + 1}, column ${pos.ch + 1}`, { path: view.file.path, ...pos });
		},
	};

	const replaceSelection: AgentTool = {
		name: "replace_selection",
		label: "Replace selection",
		description: "Replace the current selection in the active editor.",
		parameters: schema({ text: str("Replacement text") }, ["text"]),
		execute: async (_id, params) => {
			const p = params as { text: string };
			const view = activeView();
			if (!view?.file) return fail("No Markdown note is active.");
			const before = view.editor.getValue();
			permissions.assertWritable(view.file.path);
			const approved = await permissions.request({
				tool: "replace_selection",
				risk: "write",
				path: view.file.path,
				summary: `Replace selection in ${view.file.path}`,
				preview: p.text.slice(0, 4000),
			});
			if (!approved) return fail("The user denied this edit.");
			view.editor.replaceSelection(p.text);
			await view.save();
			changes.record(view.file.path, before, view.editor.getValue(), "replace_selection");
			return ok(`Updated the selection in ${view.file.path}.`, { path: view.file.path });
		},
	};

	const insertAtCursor: AgentTool = {
		name: "insert_at_cursor",
		label: "Insert at cursor",
		description: "Insert text at the cursor in the active editor.",
		parameters: schema({ text: str("Text to insert") }, ["text"]),
		execute: async (_id, params) => {
			const p = params as { text: string };
			const view = activeView();
			if (!view?.file) return fail("No Markdown note is active.");
			const before = view.editor.getValue();
			permissions.assertWritable(view.file.path);
			const approved = await permissions.request({
				tool: "insert_at_cursor",
				risk: "write",
				path: view.file.path,
				summary: `Insert text in ${view.file.path}`,
				preview: p.text.slice(0, 4000),
			});
			if (!approved) return fail("The user denied this edit.");
			view.editor.replaceRange(p.text, view.editor.getCursor());
			await view.save();
			changes.record(view.file.path, before, view.editor.getValue(), "insert_at_cursor");
			return ok(`Inserted ${p.text.length} characters.`, { path: view.file.path });
		},
	};

	const openNote: AgentTool = {
		name: "open_note",
		label: "Open note",
		description: "Open a note in the workspace; newTab opens a new tab.",
		parameters: schema({ path: str("Note path"), newTab: bool("Open in a new tab") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string; newTab?: boolean };
			try {
				const path = permissions.canRead(p.path);
				const file = app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) return fail(`Not a file: ${path}`);
				await app.workspace.getLeaf(Boolean(p.newTab)).openFile(file);
				return ok(`Opened ${path}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const openNotes: AgentTool = {
		name: "get_open_notes",
		label: "Open notes",
		description: "Notes currently open in the workspace.",
		parameters: schema({}),
		execute: async () => {
			const paths = app.workspace
				.getLeavesOfType("markdown")
				.map((leaf) => (leaf.view instanceof MarkdownView ? leaf.view.file?.path : undefined))
				.filter((path): path is string => Boolean(path));
			return ok(paths.join("\n") || "(no notes open)", { paths });
		},
	};

	return [activeNote, selection, cursor, replaceSelection, insertAtCursor, openNote, openNotes];
}

/* ----------------------------------------------------------- metadata */

export function createMetadataTools(services: ToolServices): AgentTool[] {
	const { app } = services;

	const backlinks: AgentTool = {
		name: "get_backlinks",
		label: "Backlinks",
		description: "Notes linking to the given note.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				const rows = Object.entries(app.metadataCache.resolvedLinks)
					.map(([source, targets]) => ({ source, count: targets[file.path] ?? 0 }))
					.filter((entry) => entry.count > 0)
					.sort((a, b) => b.count - a.count)
					.map((entry) => `${entry.source} (${entry.count})`);
				return ok(limitText(services, rows.join("\n") || "No backlinks."), { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const outlinks: AgentTool = {
		name: "get_outlinks",
		label: "Outgoing links",
		description: "Links and embeds inside a note.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				const cache = app.metadataCache.getFileCache(file);
				const rows = [...(cache?.links ?? []), ...(cache?.embeds ?? [])].map((link) => {
					const target = app.metadataCache.getFirstLinkpathDest(link.link, file.path);
					return `${link.link}${target ? ` → ${target.path}` : " (unresolved)"}`;
				});
				return ok(rows.join("\n") || "No outgoing links.", { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const unresolved: AgentTool = {
		name: "get_unresolved_links",
		label: "Unresolved links",
		description: "Wikilinks pointing at notes that do not exist.",
		parameters: schema({ path: str("Limit to one note; omit for the whole vault") }),
		execute: async (_id, params) => {
			const p = params as { path?: string };
			try {
				const scope = p.path ? [requireNote(services, p.path)] : app.vault.getMarkdownFiles();
				const rows: string[] = [];
				for (const file of scope) {
					for (const link of app.metadataCache.getFileCache(file)?.links ?? []) {
						if (!app.metadataCache.getFirstLinkpathDest(link.link, file.path)) rows.push(`${file.path}: ${link.link}`);
					}
				}
				return ok(limitText(services, rows.join("\n") || "No unresolved links."), { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const noteTags: AgentTool = {
		name: "get_note_tags",
		label: "Note tags",
		description: "Inline and frontmatter tags of a note.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				const cache = app.metadataCache.getFileCache(file);
				const tags = new Set<string>();
				for (const tag of cache?.tags ?? []) tags.add(tag.tag);
				const value = cache?.frontmatter?.tags;
				const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
				for (const tag of list) tags.add(`#${String(tag).replace(/^#/, "")}`);
				return ok([...tags].sort().join("\n") || "No tags.", { tags: [...tags] });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const searchTags: AgentTool = {
		name: "search_tags",
		label: "Search tags",
		description: "Find tags in the vault containing the query.",
		parameters: schema({ query: str("Tag text"), maxResults: num("Limit") }, ["query"]),
		execute: async (_id, params) => {
			const p = params as { query: string; maxResults?: number };
			try {
				const needle = p.query.replace(/^#/, "").toLowerCase();
				const counts = new Map<string, number>();
				for (const file of app.vault.getMarkdownFiles()) {
					const cache = app.metadataCache.getFileCache(file);
					for (const tag of cache?.tags ?? []) counts.set(tag.tag, (counts.get(tag.tag) ?? 0) + 1);
				}
				const rows = [...counts.entries()]
					.filter(([tag]) => tag.toLowerCase().includes(needle))
					.sort((a, b) => b[1] - a[1])
					.slice(0, Math.max(1, p.maxResults ?? 50))
					.map(([tag, count]) => `${tag} (${count})`);
				return ok(rows.join("\n") || "No matching tags.", { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const related: AgentTool = {
		name: "find_related_notes",
		label: "Related notes",
		description: "Suggest related notes by shared tags, links and folder.",
		parameters: schema({ path: str("Note path"), limit: num("How many") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string; limit?: number };
			try {
				const file = requireNote(services, p.path);
				const cache = app.metadataCache.getFileCache(file);
				const tags = new Set((cache?.tags ?? []).map((tag) => tag.tag));
				const linked = new Set((cache?.links ?? []).map((link) => app.metadataCache.getFirstLinkpathDest(link.link, file.path)?.path));
				const folder = parentOf(file.path);
				const scored: { path: string; score: number }[] = [];
				for (const other of app.vault.getMarkdownFiles()) {
					if (other.path === file.path) continue;
					let score = 0;
					for (const tag of app.metadataCache.getFileCache(other)?.tags ?? []) if (tags.has(tag.tag)) score += 3;
					if (linked.has(other.path)) score += 5;
					if (folder && other.path.startsWith(`${folder}/`)) score += 1;
					if (score > 0) scored.push({ path: other.path, score });
				}
				scored.sort((a, b) => b.score - a.score);
				const rows = scored.slice(0, Math.max(1, p.limit ?? 15)).map((row) => `${row.path} (score ${row.score})`);
				return ok(rows.join("\n") || "No related notes.", { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const headings: AgentTool = {
		name: "get_note_headings",
		label: "Headings",
		description: "Heading tree with line numbers.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				const rows = (app.metadataCache.getFileCache(file)?.headings ?? []).map(
					(h) => `${"#".repeat(h.level)} ${h.heading} (line ${h.position.start.line + 1})`,
				);
				return ok(rows.join("\n") || "No headings.", { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const blocks: AgentTool = {
		name: "get_note_blocks",
		label: "Blocks",
		description: "Block references (^id) defined in a note.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				const rows = Object.entries(app.metadataCache.getFileCache(file)?.blocks ?? {}).map(([id, block]) => `^${id} (line ${block.position.start.line + 1})`);
				return ok(rows.join("\n") || "No block references.", { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const outline: AgentTool = {
		name: "get_note_outline",
		label: "Outline",
		description: "Compact outline: word count, tags and headings.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				const cache = app.metadataCache.getFileCache(file);
				const content = await app.vault.cachedRead(file);
				const words = content.split(/\s+/).filter(Boolean).length;
				const lines = [
					`# ${file.path}`,
					`words: ${words}`,
					`tags: ${(cache?.tags ?? []).map((t) => t.tag).join(", ") || "(none)"}`,
					"",
					...(cache?.headings ?? []).map((h) => `${"  ".repeat(Math.max(0, h.level - 1))}- ${h.heading}`),
				];
				return ok(lines.join("\n"), { path: file.path, words });
			} catch (error) {
				return fail(error);
			}
		},
	};

	return [backlinks, outlinks, unresolved, noteTags, searchTags, related, headings, blocks, outline];
}

/* -------------------------------------------------------- frontmatter */

export function createFrontmatterTools(services: ToolServices): AgentTool[] {
	const { app, permissions, changes } = services;

	const getFrontmatter: AgentTool = {
		name: "get_frontmatter",
		label: "Read frontmatter",
		description: "YAML frontmatter of a note as JSON.",
		parameters: schema({ path: str("Note path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const file = requireNote(services, p.path);
				return ok(JSON.stringify(frontmatterOf(services, file), null, 2), { path: file.path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const updateFrontmatter: AgentTool = {
		name: "update_frontmatter",
		label: "Update frontmatter",
		description: "Merge properties into a note's frontmatter (null removes a key), using Obsidian's processFrontMatter.",
		parameters: schema(
			{ path: str("Note path"), properties: { type: "object", additionalProperties: true, description: "Keys to merge" } },
			["path", "properties"],
		),
		execute: async (_id, params) => {
			const p = params as { path: string; properties: Record<string, unknown> };
			try {
				const file = requireNote(services, p.path);
				permissions.assertWritable(file.path);
				const before = await app.vault.read(file);
				const approved = await permissions.request({
					tool: "update_frontmatter",
					risk: "write",
					path: file.path,
					summary: `Update frontmatter of ${file.path}`,
					preview: JSON.stringify(p.properties, null, 2),
				});
				if (!approved) return fail("The user denied this change.");
				await mutateFrontmatter(services, file, (frontmatter) => {
					for (const [key, value] of Object.entries(p.properties)) {
						if (value === null) delete frontmatter[key];
						else frontmatter[key] = value;
					}
				});
				changes.record(file.path, before, await app.vault.read(file), "update_frontmatter");
				return ok(`Updated ${Object.keys(p.properties).length} key(s).`, { path: file.path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const addProperty: AgentTool = {
		name: "add_property",
		label: "Add property",
		description: "Set one frontmatter property, dot paths allowed (e.g. aliases.0).",
		parameters: schema({ path: str("Note path"), property: str("Property name"), value: { description: "Value" } }, ["path", "property", "value"]),
		execute: async (_id, params) => {
			const p = params as { path: string; property: string; value: unknown };
			try {
				const file = requireNote(services, p.path);
				permissions.assertWritable(file.path);
				const segments = splitPropertyPath(p.property);
				if (segments.length === 0) return fail("Property name is empty.");
				const before = await app.vault.read(file);
				const approved = await permissions.request({
					tool: "add_property",
					risk: "write",
					path: file.path,
					summary: `Set ${p.property} on ${file.path}`,
					preview: JSON.stringify({ [p.property]: p.value }, null, 2),
				});
				if (!approved) return fail("The user denied this change.");
				await mutateFrontmatter(services, file, (frontmatter) => {
					let cursor: Record<string, unknown> = frontmatter;
					for (const segment of segments.slice(0, -1)) {
						const next = cursor[segment];
						if (typeof next !== "object" || next === null) cursor[segment] = {};
						cursor = cursor[segment] as Record<string, unknown>;
					}
					cursor[segments[segments.length - 1]] = p.value;
				});
				changes.record(file.path, before, await app.vault.read(file), "add_property");
				return ok(`Set ${p.property} on ${file.path}.`, { path: file.path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const removeProperty: AgentTool = {
		name: "remove_property",
		label: "Remove property",
		description: "Remove a frontmatter property.",
		parameters: schema({ path: str("Note path"), property: str("Property name") }, ["path", "property"]),
		execute: async (_id, params) => {
			const p = params as { path: string; property: string };
			try {
				const file = requireNote(services, p.path);
				permissions.assertWritable(file.path);
				const before = await app.vault.read(file);
				const approved = await permissions.request({
					tool: "remove_property",
					risk: "write",
					path: file.path,
					summary: `Remove ${p.property} from ${file.path}`,
				});
				if (!approved) return fail("The user denied this change.");
				await mutateFrontmatter(services, file, (frontmatter) => {
					delete frontmatter[splitPropertyPath(p.property)[0]];
				});
				changes.record(file.path, before, await app.vault.read(file), "remove_property");
				return ok(`Removed ${p.property}.`, { path: file.path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const queryProperties: AgentTool = {
		name: "query_properties",
		label: "Query properties",
		description: "Find notes whose frontmatter matches a property/value.",
		parameters: schema(
			{ property: str("Property name"), value: { description: "Optional value" }, folder: str("Optional folder"), limit: num("Limit") },
			["property"],
		),
		execute: async (_id, params) => {
			const p = params as { property: string; value?: unknown; folder?: string; limit?: number };
			try {
				const segments = splitPropertyPath(p.property);
				const limit = Math.max(1, p.limit ?? 50);
				const rows: string[] = [];
				for (const file of app.vault.getMarkdownFiles()) {
					if (p.folder && !file.path.startsWith(`${p.folder.replace(/\/+$/, "")}/`)) continue;
					const frontmatter = frontmatterOf(services, file);
					let current: unknown = frontmatter;
					for (const segment of segments) {
						current = typeof current === "object" && current !== null ? (current as Record<string, unknown>)[segment] : undefined;
					}
					if (current === undefined) continue;
					if (p.value !== undefined && JSON.stringify(current) !== JSON.stringify(p.value)) continue;
					rows.push(`${file.path}: ${JSON.stringify(current)}`);
					if (rows.length >= limit) break;
				}
				return ok(rows.join("\n") || "No notes matched.", { count: rows.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	return [getFrontmatter, updateFrontmatter, addProperty, removeProperty, queryProperties];
}

/* -------------------------------------------------------------- canvas */

interface CanvasNode {
	id: string;
	type: "text" | "file" | "link" | "group";
	x: number;
	y: number;
	width: number;
	height: number;
	text?: string;
	file?: string;
	url?: string;
	label?: string;
	color?: string;
}

interface CanvasEdge {
	id: string;
	fromNode: string;
	toNode: string;
	fromSide?: "top" | "right" | "bottom" | "left";
	toSide?: "top" | "right" | "bottom" | "left";
	label?: string;
}

interface Canvas {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
}

export function parseCanvas(text: string, path: string): Canvas {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text || "{}");
	} catch (error) {
		throw new Error(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	const canvas = (parsed ?? {}) as Partial<Canvas>;
	return { nodes: Array.isArray(canvas.nodes) ? canvas.nodes : [], edges: Array.isArray(canvas.edges) ? canvas.edges : [] };
}

export function validateCanvas(canvas: Canvas): string[] {
	const problems: string[] = [];
	const ids = new Set<string>();
	for (const node of canvas.nodes) {
		if (!node.id) problems.push("A node is missing its id.");
		if (ids.has(node.id)) problems.push(`Duplicate node id ${node.id}.`);
		ids.add(node.id);
		if (!["text", "file", "link", "group"].includes(node.type)) problems.push(`Node ${node.id} has unknown type ${node.type}.`);
		if (node.type === "text" && typeof node.text !== "string") problems.push(`Text node ${node.id} has no text.`);
		if (node.type === "file" && !node.file) problems.push(`File node ${node.id} has no file.`);
		if (node.type === "link" && !node.url) problems.push(`Link node ${node.id} has no url.`);
	}
	for (const edge of canvas.edges) {
		if (!ids.has(edge.fromNode)) problems.push(`Edge ${edge.id} references missing node ${edge.fromNode}.`);
		if (!ids.has(edge.toNode)) problems.push(`Edge ${edge.id} references missing node ${edge.toNode}.`);
	}
	return problems;
}

export function createCanvasTools(services: ToolServices): AgentTool[] {
	const { app, fs, permissions, changes } = services;

	const load = async (rawPath: string, writable = false) => {
		const path = writable ? permissions.assertWritable(rawPath) : permissions.canRead(rawPath);
		const text = await fs.readText(path);
		return { path, canvas: parseCanvas(text, path), text };
	};

	const save = async (path: string, canvas: Canvas, before: string) => {
		const problems = validateCanvas(canvas);
		if (problems.length > 0) throw new Error(`Invalid canvas: ${problems.join("; ")}`);
		const next = JSON.stringify(canvas, null, "\t");
		await fs.writeText(path, next);
		changes.record(path, before, next, "canvas");
	};

	const read: AgentTool = {
		name: "read_canvas",
		label: "Read canvas",
		description: "Read a .canvas file as JSON.",
		parameters: schema({ path: str("Canvas path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const { path, canvas } = await load(p.path);
				return ok(JSON.stringify(canvas, null, 2), { path, nodes: canvas.nodes.length, edges: canvas.edges.length });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const create: AgentTool = {
		name: "create_canvas",
		label: "Create canvas",
		description: "Create an empty .canvas file or a given canvas object.",
		parameters: schema({ path: str("Canvas path"), canvas: { type: "object", additionalProperties: true } }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string; canvas?: Canvas };
			try {
				const path = permissions.assertWritable(p.path.endsWith(".canvas") ? p.path : `${p.path}.canvas`);
				if (await fs.exists(path)) return fail(`${path} already exists.`);
				const canvas = p.canvas ?? { nodes: [], edges: [] };
				const approved = await permissions.request({ tool: "create_canvas", risk: "write", path, summary: `Create canvas ${path}` });
				if (!approved) return fail("The user denied this creation.");
				await save(path, canvas, "");
				return ok(`Created ${path}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const fields = {
		path: str("Canvas path"),
		id: str("Node id"),
		type: { type: "string", enum: ["text", "file", "link", "group"] },
		x: num("x"), y: num("y"), width: num("width"), height: num("height"),
		text: str("Text"), file: str("Vault file path"), url: str("URL"), label: str("Label"), color: str("Color"),
	};

	const addNode: AgentTool = {
		name: "add_canvas_node",
		label: "Add canvas node",
		description: "Append a node to a canvas.",
		parameters: schema(fields, ["path", "id", "type", "x", "y"]),
		execute: async (_id, params) => {
			const p = params as Partial<CanvasNode> & { path: string };
			try {
				const { path, canvas, text } = await load(p.path, true);
				if (canvas.nodes.some((node) => node.id === p.id)) return fail(`Node id already exists: ${p.id}`);
				const node: CanvasNode = {
					id: p.id as string,
					type: p.type as CanvasNode["type"],
					x: p.x ?? 0,
					y: p.y ?? 0,
					width: p.width ?? 250,
					height: p.height ?? 120,
					...(p.text !== undefined ? { text: p.text } : {}),
					...(p.file !== undefined ? { file: p.file } : {}),
					...(p.url !== undefined ? { url: p.url } : {}),
					...(p.label !== undefined ? { label: p.label } : {}),
					...(p.color !== undefined ? { color: p.color } : {}),
				};
				canvas.nodes.push(node);
				const approved = await permissions.request({ tool: "add_canvas_node", risk: "write", path, summary: `Add node ${node.id} to ${path}` });
				if (!approved) return fail("The user denied this change.");
				await save(path, canvas, text);
				return ok(`Added node ${node.id}.`, { path, id: node.id });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const updateNode: AgentTool = {
		name: "update_canvas_node",
		label: "Update canvas node",
		description: "Update fields of an existing canvas node.",
		parameters: schema(fields, ["path", "id"]),
		execute: async (_id, params) => {
			const p = params as Partial<CanvasNode> & { path: string; id: string };
			try {
				const { path, canvas, text } = await load(p.path, true);
				const node = canvas.nodes.find((entry) => entry.id === p.id);
				if (!node) return fail(`Node not found: ${p.id}`);
				const { path: _path, id: _id, ...rest } = p;
				Object.assign(node, rest);
				const approved = await permissions.request({ tool: "update_canvas_node", risk: "write", path, summary: `Update node ${p.id}` });
				if (!approved) return fail("The user denied this change.");
				await save(path, canvas, text);
				return ok(`Updated node ${p.id}.`, { path, id: p.id });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const removeNode: AgentTool = {
		name: "remove_canvas_node",
		label: "Remove canvas node",
		description: "Remove a node and its edges.",
		parameters: schema({ path: str("Canvas path"), id: str("Node id") }, ["path", "id"]),
		execute: async (_id, params) => {
			const p = params as { path: string; id: string };
			try {
				const { path, canvas, text } = await load(p.path, true);
				const index = canvas.nodes.findIndex((entry) => entry.id === p.id);
				if (index < 0) return fail(`Node not found: ${p.id}`);
				canvas.nodes.splice(index, 1);
				canvas.edges = canvas.edges.filter((edge) => edge.fromNode !== p.id && edge.toNode !== p.id);
				const approved = await permissions.request({ tool: "remove_canvas_node", risk: "delete", path, summary: `Remove node ${p.id}` });
				if (!approved) return fail("The user denied this change.");
				await save(path, canvas, text);
				return ok(`Removed node ${p.id}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const addEdge: AgentTool = {
		name: "add_canvas_edge",
		label: "Add canvas edge",
		description: "Connect two canvas nodes.",
		parameters: schema(
			{
				path: str("Canvas path"),
				id: str("Edge id"),
				fromNode: str("Source node id"),
				toNode: str("Target node id"),
				fromSide: { type: "string", enum: ["top", "right", "bottom", "left"] },
				toSide: { type: "string", enum: ["top", "right", "bottom", "left"] },
				label: str("Label"),
			},
			["path", "fromNode", "toNode"],
		),
		execute: async (_id, params) => {
			const p = params as Partial<CanvasEdge> & { path: string; fromNode: string; toNode: string };
			try {
				const { path, canvas, text } = await load(p.path, true);
				const edge: CanvasEdge = {
					id: p.id ?? `edge-${canvas.edges.length + 1}`,
					fromNode: p.fromNode,
					toNode: p.toNode,
					...(p.fromSide ? { fromSide: p.fromSide } : {}),
					...(p.toSide ? { toSide: p.toSide } : {}),
					...(p.label ? { label: p.label } : {}),
				};
				canvas.edges.push(edge);
				const problems = validateCanvas(canvas);
				if (problems.length > 0) return fail(problems.join("; "));
				const approved = await permissions.request({ tool: "add_canvas_edge", risk: "write", path, summary: `Connect ${edge.fromNode} → ${edge.toNode}` });
				if (!approved) return fail("The user denied this change.");
				await save(path, canvas, text);
				return ok(`Added edge ${edge.id}.`, { path, id: edge.id });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const validate: AgentTool = {
		name: "validate_canvas",
		label: "Validate canvas",
		description: "Check a canvas against the JSON Canvas spec.",
		parameters: schema({ path: str("Canvas path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const { path, canvas } = await load(p.path);
				const problems = validateCanvas(canvas);
				return ok(problems.length ? `Problems:\n${problems.join("\n")}` : `Valid canvas: ${canvas.nodes.length} nodes, ${canvas.edges.length} edges.`, {
					path,
					valid: problems.length === 0,
				});
			} catch (error) {
				return fail(error);
			}
		},
	};

	void app;
	return [read, create, addNode, updateNode, removeNode, addEdge, validate];
}

/* --------------------------------------------------------------- bases */

export interface BaseConfig {
	filters?: unknown;
	properties?: Record<string, Record<string, unknown>>;
	formulas?: Record<string, string>;
	summaries?: Record<string, string>;
	views?: { type: string; name: string; [key: string]: unknown }[];
	[key: string]: unknown;
}

export function parseBase(text: string, path: string): BaseConfig {
	if (!text.trim()) return {};
	try {
		const parsed = parseYaml(text);
		if (parsed === null || parsed === undefined) return {};
		if (typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not a mapping");
		return parsed as BaseConfig;
	} catch (error) {
		throw new Error(`${path} is not valid Bases YAML: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export function validateBase(config: BaseConfig): string[] {
	const problems: string[] = [];
	const allowed = new Set(["filters", "properties", "formulas", "summaries", "views"]);
	for (const key of Object.keys(config)) if (!allowed.has(key)) problems.push(`Unknown top-level key: ${key}`);
	if (config.views !== undefined && !Array.isArray(config.views)) problems.push("views must be an array.");
	if (Array.isArray(config.views)) {
		config.views.forEach((view, index) => {
			if (!view || typeof view !== "object") problems.push(`views[${index}] must be an object.`);
			else {
				if (!view.type) problems.push(`views[${index}] is missing type.`);
				if (!view.name) problems.push(`views[${index}] is missing name.`);
			}
		});
	}
	return problems;
}

export function createBasesTools(services: ToolServices): AgentTool[] {
	const { fs, permissions, changes } = services;

	const load = async (rawPath: string, writable = false) => {
		const path = writable ? permissions.assertWritable(rawPath) : permissions.canRead(rawPath);
		const text = await fs.readText(path);
		return { path, config: parseBase(text, path), text };
	};

	const read: AgentTool = {
		name: "read_base",
		label: "Read base",
		description: "Read a .base file as JSON.",
		parameters: schema({ path: str("Base path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const { path, config } = await load(p.path);
				return ok(JSON.stringify(config, null, 2), { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const create: AgentTool = {
		name: "create_base",
		label: "Create base",
		description: "Create a .base file with filters, properties, formulas and views.",
		parameters: schema({ path: str("Base path"), config: { type: "object", additionalProperties: true } }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string; config?: BaseConfig };
			try {
				const path = permissions.assertWritable(p.path.endsWith(".base") ? p.path : `${p.path}.base`);
				if (await fs.exists(path)) return fail(`${path} already exists.`);
				const config = p.config ?? {};
				const problems = validateBase(config);
				if (problems.length > 0) return fail(problems.join("; "));
				const approved = await permissions.request({ tool: "create_base", risk: "write", path, summary: `Create base ${path}` });
				if (!approved) return fail("The user denied this creation.");
				const next = stringifyYaml(config);
				await fs.writeText(path, next);
				changes.record(path, "", next, "create_base");
				return ok(`Created ${path}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const edit: AgentTool = {
		name: "edit_base",
		label: "Edit base",
		description: "Merge changes into a .base file.",
		parameters: schema({ path: str("Base path"), config: { type: "object", additionalProperties: true } }, ["path", "config"]),
		execute: async (_id, params) => {
			const p = params as { path: string; config: BaseConfig };
			try {
				const { path, config, text } = await load(p.path, true);
				const merged: BaseConfig = {
					...config,
					...p.config,
					properties: { ...(config.properties ?? {}), ...(p.config.properties ?? {}) },
					formulas: { ...(config.formulas ?? {}), ...(p.config.formulas ?? {}) },
					summaries: { ...(config.summaries ?? {}), ...(p.config.summaries ?? {}) },
				};
				const problems = validateBase(merged);
				if (problems.length > 0) return fail(problems.join("; "));
				const approved = await permissions.request({ tool: "edit_base", risk: "write", path, summary: `Edit base ${path}`, preview: stringifyYaml(merged) });
				if (!approved) return fail("The user denied this change.");
				const next = stringifyYaml(merged);
				await fs.writeText(path, next);
				changes.record(path, text, next, "edit_base");
				return ok(`Updated ${path}.`, { path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const validate: AgentTool = {
		name: "validate_base",
		label: "Validate base",
		description: "Check a .base file against the Bases format.",
		parameters: schema({ path: str("Base path") }, ["path"]),
		execute: async (_id, params) => {
			const p = params as { path: string };
			try {
				const { path, config } = await load(p.path);
				const problems = validateBase(config);
				return ok(problems.length ? problems.join("\n") : `Valid base: ${path}`, { path, valid: problems.length === 0 });
			} catch (error) {
				return fail(error);
			}
		},
	};

	return [read, create, edit, validate];
}

/* -------------------------------------------------------------- skills */

export function createSkillTools(services: ToolServices): AgentTool[] {
	const readSkill: AgentTool = {
		name: "read_skill",
		label: "Load skill",
		description: "Load the full instructions of a skill by name, plus its reference file list.",
		parameters: schema({ name: str("Skill name") }, ["name"]),
		execute: async (_id, params) => {
			const p = params as { name: string };
			try {
				if (!services.settings().skillsEnabled) return fail("Skills are disabled in settings.");
				const skill = await services.skills.find(p.name);
				if (!skill) return fail(`No skill named "${p.name}".`);
				const parts = [`# Skill: ${skill.name}`, "", skill.body];
				if (skill.references.length > 0) parts.push("", "Reference files:", ...skill.references.map((file) => `- ${file}`));
				if (skill.mobileRestricted) parts.push("", "Note: this skill references shell or scripting tools unavailable on mobile.");
				return ok(limitText(services, parts.join("\n")), { name: skill.name, path: skill.path });
			} catch (error) {
				return fail(error);
			}
		},
	};

	const readSkillFile: AgentTool = {
		name: "read_skill_file",
		label: "Read skill file",
		description: "Read a reference or asset file from a skill folder.",
		parameters: schema({ name: str("Skill name"), file: str("Relative file") }, ["name", "file"]),
		execute: async (_id, params) => {
			const p = params as { name: string; file: string };
			try {
				const skill = await services.skills.find(p.name);
				if (!skill) return fail(`No skill named "${p.name}".`);
				return ok(limitText(services, await services.skills.readReference(skill, p.file)), { name: skill.name, file: p.file });
			} catch (error) {
				return fail(error);
			}
		},
	};

	return [readSkill, readSkillFile];
}

/* ------------------------------------------------------------ registry */

export interface ToolInfo {
	name: string;
	label: string;
	description: string;
	category: string;
}

type Categorized = AgentTool & { category?: string };

const GROUPS: [string, (services: ToolServices) => AgentTool[]][] = [
	["Vault", createVaultTools],
	["Editor", createEditorTools],
	["Metadata", createMetadataTools],
	["Frontmatter", createFrontmatterTools],
	["Canvas", createCanvasTools],
	["Bases", createBasesTools],
	["Skills", createSkillTools],
];

function allTools(services: ToolServices): AgentTool[] {
	const tools: AgentTool[] = [];
	for (const [category, factory] of GROUPS) {
		for (const tool of factory(services)) {
			(tool as Categorized).category = category;
			tools.push(tool);
		}
	}
	return tools;
}

export function createToolSet(services: ToolServices, disabled: string[] = []): AgentTool[] {
	const disabledSet = new Set(disabled);
	return allTools(services).filter((tool) => !disabledSet.has(tool.name));
}

export function describeTools(services: ToolServices): ToolInfo[] {
	return allTools(services).map((tool) => ({
		name: tool.name,
		label: tool.label,
		description: tool.description,
		category: (tool as Categorized).category ?? "Other",
	}));
}

void toVaultPath;
void isUnder;
