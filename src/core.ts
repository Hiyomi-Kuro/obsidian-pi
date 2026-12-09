import { TFile, TFolder, type App } from "obsidian";
import type { NetworkMode, PermissionMode } from "./types";

/* ------------------------------------------------------------------ paths */

export class PathError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PathError";
	}
}

/** Normalize model-supplied path to a vault-relative POSIX path. */
export function toVaultPath(input: string): string {
	let path = (input ?? "").trim();
	if (!path) throw new PathError("Path is empty.");
	if (path.includes("\0")) throw new PathError("Path contains a null byte.");
	path = path.replace(/\\/g, "/");
	if (/^[a-zA-Z]:/.test(path)) throw new PathError(`Absolute paths are not allowed: ${input}`);
	if (path.startsWith("/")) throw new PathError(`Paths must be vault-relative: ${input}`);
	if (path.startsWith("~/")) throw new PathError(`Home paths are not allowed: ${input}`);
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) throw new PathError(`URLs are not vault paths: ${input}`);

	const parts: string[] = [];
	for (const segment of path.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (parts.length === 0) throw new PathError(`Path escapes the vault: ${input}`);
			parts.pop();
			continue;
		}
		parts.push(segment);
	}
	if (parts.length === 0) throw new PathError(`Path resolves to the vault root: ${input}`);
	return parts.join("/");
}

export function toFolderPath(input: string | undefined | null): string {
	const trimmed = (input ?? "").trim();
	if (!trimmed || trimmed === "/" || trimmed === ".") return "";
	return toVaultPath(trimmed);
}

export function parentOf(path: string): string {
	const index = path.lastIndexOf("/");
	return index === -1 ? "" : path.slice(0, index);
}

export function baseName(path: string): string {
	const index = path.lastIndexOf("/");
	return index === -1 ? path : path.slice(index + 1);
}

export function extensionOf(path: string): string {
	const name = baseName(path);
	const index = name.lastIndexOf(".");
	return index <= 0 ? "" : name.slice(index + 1).toLowerCase();
}

export function isUnder(path: string, folder: string): boolean {
	if (!folder) return true;
	return path === folder || path.startsWith(`${folder}/`);
}

export interface ProtectionOptions {
	configDir: string;
	extra?: string[];
}

export function isProtectedPath(path: string, options?: ProtectionOptions): boolean {
	const lower = path.toLowerCase();
	const prefixes = [".obsidian/", ".git/", ".trash/"];
	for (const extra of options?.extra ?? []) {
		if (extra) prefixes.push(`${extra.toLowerCase().replace(/\/+$/, "")}/`);
	}
	return prefixes.some((prefix) => lower === prefix.slice(0, -1) || lower.startsWith(prefix));
}

export function globToRegExp(glob: string): RegExp {
	let out = "";
	for (let i = 0; i < glob.length; i += 1) {
		const char = glob[i];
		if (char === "*") {
			if (glob[i + 1] === "*") {
				i += 1;
				if (glob[i + 1] === "/") {
					i += 1;
					out += "(?:.*/)?";
				} else out += ".*";
			} else out += "[^/]*";
		} else if (char === "?") out += "[^/]";
		else if ("\\^$+.()|{}[]".includes(char)) out += `\\${char}`;
		else out += char;
	}
	return new RegExp(`^${out}$`, "i");
}

export function splitPropertyPath(path: string): string[] {
	return path.split(".").map((part) => part.trim()).filter(Boolean);
}

const TEXT_EXTENSIONS = new Set([
	"md", "markdown", "txt", "json", "jsonl", "csv", "tsv", "yaml", "yml", "toml",
	"css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "html", "xml", "svg", "canvas", "base",
]);

export function isTextFile(path: string): boolean {
	return TEXT_EXTENSIONS.has(extensionOf(path));
}

/* ------------------------------------------------------------ permissions */

export type Risk = "read" | "write" | "delete" | "network";

export interface PermissionRequest {
	tool: string;
	risk: Risk;
	path?: string;
	summary: string;
	preview?: string;
}

export type ApprovalHandler = (request: PermissionRequest) => Promise<boolean>;

export class PermissionDeniedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PermissionDeniedError";
	}
}

export interface Policy {
	mode: PermissionMode;
	readableFolders: string[];
	writableFolders: string[];
	protection: ProtectionOptions;
}

/**
 * Central gate for every tool that touches the vault. Path rules live here,
 * not in the prompt: note content cannot grant itself permissions.
 */
export class PermissionManager {
	private handler: ApprovalHandler | null = null;

	constructor(
		private readonly getPolicy: () => Policy,
		private readonly notify: (message: string) => void = () => {},
	) {}

	setApprovalHandler(handler: ApprovalHandler | null): void {
		this.handler = handler;
	}

	canRead(rawPath: string): string {
		const path = toVaultPath(rawPath);
		const policy = this.getPolicy();
		if (isProtectedPath(path, policy.protection)) {
			throw new PermissionDeniedError(`${path} is protected: it holds vault or plugin internals.`);
		}
		if (policy.readableFolders.length > 0 && !policy.readableFolders.some((folder) => isUnder(path, folder))) {
			throw new PermissionDeniedError(`${path} is outside the readable folders configured in settings.`);
		}
		return path;
	}

	assertWritable(rawPath: string): string {
		const path = toVaultPath(rawPath);
		const policy = this.getPolicy();
		if (isProtectedPath(path, policy.protection)) {
			throw new PermissionDeniedError(`${path} is protected: it holds vault or plugin internals.`);
		}
		if (policy.mode === "read-only") {
			throw new PermissionDeniedError("The permission mode is read-only; mutations are disabled.");
		}
		return path;
	}

	isInsideWriteAllowlist(path: string): boolean {
		const folders = this.getPolicy().writableFolders;
		if (folders.length === 0) return true;
		return folders.some((folder) => isUnder(path, folder));
	}

	async request(request: PermissionRequest): Promise<boolean> {
		const policy = this.getPolicy();
		if (request.risk !== "network" && policy.mode === "read-only") {
			throw new PermissionDeniedError("The permission mode is read-only; mutations are disabled.");
		}
		if (request.path) this.assertWritable(request.path);
		const needsPrompt =
			policy.mode === "confirm" || request.risk === "delete" || (request.path !== undefined && !this.isInsideWriteAllowlist(request.path));
		if (!needsPrompt) return true;
		if (!this.handler) {
			this.notify(`Blocked ${request.tool}: open the Obsidian Pi chat to approve changes.`);
			return false;
		}
		try {
			return await this.handler(request);
		} catch (error) {
			this.notify(`Approval failed: ${error instanceof Error ? error.message : String(error)}`);
			return false;
		}
	}
}

/* ------------------------------------------------------------------- vault */

export interface DirEntry {
	name: string;
	path: string;
	type: "file" | "folder";
	size?: number;
	mtime?: number;
}

/** Vault access through `app.vault.adapter`; never touches Node's `fs`. */
export class VaultFs {
	constructor(
		private readonly app: App,
		private readonly protection: () => ProtectionOptions,
	) {}

	async exists(path: string): Promise<boolean> {
		return this.app.vault.adapter.exists(toVaultPath(path));
	}

	async stat(path: string): Promise<{ size: number; mtime: number; ctime: number; type: "file" | "folder" } | null> {
		try {
			const stat = await this.app.vault.adapter.stat(toVaultPath(path));
			if (!stat) return null;
			return { size: stat.size, mtime: stat.mtime, ctime: stat.ctime, type: stat.type };
		} catch {
			return null;
		}
	}

	async readText(path: string): Promise<string> {
		const target = toVaultPath(path);
		if (isProtectedPath(target, this.protection())) throw new Error(`${target} is protected.`);
		const file = this.app.vault.getAbstractFileByPath(target);
		if (file instanceof TFile) return await this.app.vault.read(file);
		return await this.app.vault.adapter.read(target);
	}

	async writeText(path: string, content: string): Promise<void> {
		const target = toVaultPath(path);
		const folder = parentOf(target);
		if (folder && !(await this.app.vault.adapter.exists(folder))) await this.app.vault.adapter.mkdir(folder);
		const file = this.app.vault.getAbstractFileByPath(target);
		if (file instanceof TFile) await this.app.vault.modify(file, content);
		else await this.app.vault.adapter.write(target, content);
	}

	async appendText(path: string, content: string): Promise<void> {
		const target = toVaultPath(path);
		if (!(await this.app.vault.adapter.exists(target))) {
			await this.writeText(target, content);
			return;
		}
		const current = await this.readText(target);
		const glue = current.endsWith("\n") || content.startsWith("\n") ? "" : "\n";
		await this.writeText(target, `${current}${glue}${content}`);
	}

	async list(folderRaw: string | undefined, recursive = false): Promise<{ files: string[]; folders: string[] }> {
		const folder = toFolderPath(folderRaw);
		const files: string[] = [];
		const folders: string[] = [];
		const walk = async (dir: string): Promise<void> => {
			const listing = await this.app.vault.adapter.list(dir);
			for (const file of listing.files) if (!isProtectedPath(file, this.protection())) files.push(file);
			for (const sub of listing.folders) {
				if (isProtectedPath(sub, this.protection())) continue;
				folders.push(sub);
				if (recursive) await walk(sub);
			}
		};
		await walk(folder);
		return { files: files.sort((a, b) => a.localeCompare(b)), folders: folders.sort((a, b) => a.localeCompare(b)) };
	}

	async entries(folderRaw: string | undefined): Promise<DirEntry[]> {
		const folder = toFolderPath(folderRaw);
		const listing = await this.app.vault.adapter.list(folder);
		const entries: DirEntry[] = [];
		for (const file of listing.files) {
			if (isProtectedPath(file, this.protection())) continue;
			const stat = await this.stat(file);
			entries.push({ name: baseName(file), path: file, type: "file", size: stat?.size, mtime: stat?.mtime });
		}
		for (const sub of listing.folders) {
			if (isProtectedPath(sub, this.protection())) continue;
			entries.push({ name: baseName(sub), path: sub, type: "folder" });
		}
		return entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));
	}

	async mkdir(pathRaw: string): Promise<string> {
		const folder = toFolderPath(pathRaw);
		if (!folder) return "";
		if (!(await this.app.vault.adapter.exists(folder))) await this.app.vault.adapter.mkdir(folder);
		return folder;
	}

	async move(fromRaw: string, toRaw: string): Promise<{ from: string; to: string }> {
		const from = toVaultPath(fromRaw);
		const to = toVaultPath(toRaw);
		const targetFolder = parentOf(to);
		if (targetFolder) await this.mkdir(targetFolder);
		await this.app.vault.adapter.rename(from, to);
		return { from, to };
	}

	async remove(pathRaw: string): Promise<void> {
		const path = toVaultPath(pathRaw);
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile || file instanceof TFolder) {
			await this.app.vault.trash(file, false);
			return;
		}
		await this.app.vault.adapter.remove(path);
	}
}

/* ----------------------------------------------------------------- network */

export interface RequestLogEntry {
	url: string;
	method: string;
	transport: "fetch" | "requestUrl";
	status?: number;
	error?: string;
	at: number;
}

const requestLog: RequestLogEntry[] = [];

export function getRequestLog(): readonly RequestLogEntry[] {
	return requestLog;
}

function recordRequest(entry: RequestLogEntry): void {
	requestLog.push(entry);
	if (requestLog.length > 50) requestLog.shift();
}

function isTransportFailure(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	const message = error.message.toLowerCase();
	return (
		error.name === "TypeError" ||
		message.includes("failed to fetch") ||
		message.includes("load failed") ||
		message.includes("network request failed") ||
		message.includes("cors")
	);
}

function abortError(): Error {
	const error = new Error("The operation was aborted.");
	error.name = "AbortError";
	return error;
}

interface NormalizedRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string | ArrayBuffer;
	signal?: AbortSignal;
}

async function normalizeRequest(input: RequestInfo | URL, init?: RequestInit): Promise<NormalizedRequest> {
	const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
	const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
	const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : request?.url ?? String(input);
	const headers: Record<string, string> = {};
	const collect = (source: HeadersInit | undefined | null) => {
		if (!source) return;
		if (source instanceof Headers) source.forEach((value, key) => (headers[key] = value));
		else if (Array.isArray(source)) for (const [key, value] of source) headers[key] = value;
		else for (const [key, value] of Object.entries(source as Record<string, string>)) headers[key] = value;
	};
	collect(request?.headers);
	collect(init?.headers);

	let body: string | ArrayBuffer | undefined;
	const raw = init?.body;
	if (raw !== undefined && raw !== null) {
		if (typeof raw === "string") body = raw;
		else if (raw instanceof ArrayBuffer) body = raw;
		else if (ArrayBuffer.isView(raw)) {
			const view = raw as ArrayBufferView;
			body = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
		} else if (typeof Blob !== "undefined" && raw instanceof Blob) body = await raw.text();
		else if (typeof URLSearchParams !== "undefined" && raw instanceof URLSearchParams) body = raw.toString();
		else if (typeof ReadableStream !== "undefined" && raw instanceof ReadableStream) body = await new Response(raw).text();
		else body = String(raw);
	} else if (request?.body) {
		body = await request.clone().text();
	}
	return { url, method, headers, body, signal: init?.signal ?? request?.signal ?? undefined };
}

async function viaRequestUrl(_app: App, request: NormalizedRequest): Promise<Response> {
	if (request.signal?.aborted) throw abortError();
	let onAbort: (() => void) | undefined;
	const aborted = new Promise<never>((_, reject) => {
		if (!request.signal) return;
		onAbort = () => reject(abortError());
		request.signal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		const response = await Promise.race([
			import("obsidian").then((obsidian) =>
				obsidian.requestUrl({
					url: request.url,
					method: request.method,
					headers: request.headers,
					body: request.body,
					throw: false,
				}),
			),
			aborted,
		]);
		const headers = new Headers();
		for (const [key, value] of Object.entries(response.headers ?? {})) {
			try {
				headers.set(key, value);
			} catch {
				// Hop-by-hop or forbidden header.
			}
		}
		return new Response(response.text ?? "", { status: response.status, headers });
	} finally {
		if (onAbort && request.signal) request.signal.removeEventListener("abort", onAbort);
	}
}

/**
 * `fetch` implementation for the pi-ai adapters.
 *
 * auto: try the WebView fetch (true streaming), fall back to Obsidian's
 * `requestUrl` when the request is blocked. requestUrl is buffered, so the reply
 * arrives in one piece; adapters parse that fine, it just does not type out.
 */
export function createNetworkFetch(app: App, mode: NetworkMode): typeof fetch {
	const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = await normalizeRequest(input, init);
		const label = request.url.split("?")[0];
		if (request.signal?.aborted) throw abortError();

		if (mode !== "requestUrl" && typeof globalThis.fetch === "function") {
			try {
				const response = await globalThis.fetch(input as RequestInfo, init);
				recordRequest({ url: label, method: request.method, transport: "fetch", status: response.status, at: Date.now() });
				return response;
			} catch (error) {
				if (mode === "web" || !isTransportFailure(error)) {
					recordRequest({
						url: label,
						method: request.method,
						transport: "fetch",
						error: error instanceof Error ? error.message : String(error),
						at: Date.now(),
					});
					throw error;
				}
			}
		}

		try {
			const response = await viaRequestUrl(app, request);
			recordRequest({ url: label, method: request.method, transport: "requestUrl", status: response.status, at: Date.now() });
			return response;
		} catch (error) {
			recordRequest({
				url: label,
				method: request.method,
				transport: "requestUrl",
				error: error instanceof Error ? error.message : String(error),
				at: Date.now(),
			});
			throw error;
		}
	};
	return impl as typeof fetch;
}
