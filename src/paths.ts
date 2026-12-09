/**
 * Vault path handling. Pure functions, no Obsidian import: identical behaviour
 * on desktop and mobile, and unit-testable.
 *
 * Agent-facing paths are always vault-relative, POSIX-style, without a leading
 * slash.
 */

export class PathError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PathError";
	}
}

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

/** Paths the agent may never read or write, whatever the permission mode. */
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
				} else {
					out += ".*";
				}
			} else {
				out += "[^/]*";
			}
		} else if (char === "?") {
			out += "[^/]";
		} else if ("\\^$+.()|{}[]".includes(char)) {
			out += `\\${char}`;
		} else {
			out += char;
		}
	}
	return new RegExp(`^${out}$`, "i");
}

export function splitPropertyPath(path: string): string[] {
	return path
		.split(".")
		.map((part) => part.trim())
		.filter(Boolean);
}

export const TEXT_EXTENSIONS = new Set([
	"md", "markdown", "txt", "json", "jsonl", "csv", "tsv", "yaml", "yml", "toml",
	"css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "html", "xml", "svg", "canvas", "base",
]);

export function isTextFile(path: string): boolean {
	return TEXT_EXTENSIONS.has(extensionOf(path));
}
