import { parseYaml, type App } from "obsidian";
import { toFolderPath } from "./core";

export interface SkillEntry {
	name: string;
	description: string;
	slug: string;
	path: string;
	dir: string;
	references: string[];
	assets: string[];
	body: string;
	mobileRestricted: boolean;
}

interface Frontmatter {
	name?: unknown;
	description?: unknown;
}

const RESTRICTED = /\b(bash|shell|python|node\.?js|npm|deno|bun|terminal|命令行|脚本)\b/i;

/**
 * Agent Skills from `<dataDir>/skills/<slug>/SKILL.md`.
 *
 * Progressive disclosure: `index()` exposes only name + description; the model
 * calls `read_skill` to load a body, and `read_skill_file` for references.
 */
export class SkillLoader {
	private cache: SkillEntry[] | null = null;

	constructor(
		private readonly app: App,
		private readonly getDataDir: () => string,
	) {}

	invalidate(): void {
		this.cache = null;
	}

	private root(): string {
		return `${toFolderPath(this.getDataDir())}/skills`;
	}

	async index(): Promise<SkillEntry[]> {
		if (this.cache) return this.cache;
		const skills: SkillEntry[] = [];
		const root = this.root();
		if (await this.app.vault.adapter.exists(root)) {
			const listing = await this.app.vault.adapter.list(root);
			for (const folder of listing.folders) {
				const file = `${folder}/SKILL.md`;
				if (!(await this.app.vault.adapter.exists(file))) continue;
				try {
					skills.push(await this.parse(file, folder));
				} catch (error) {
					console.warn(`[obsidian-pi] skipped skill ${folder}`, error);
				}
			}
		}
		this.cache = skills.sort((a, b) => a.name.localeCompare(b.name));
		return this.cache;
	}

	private async parse(path: string, dir: string): Promise<SkillEntry> {
		const raw = await this.app.vault.adapter.read(path);
		const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
		let frontmatter: Frontmatter = {};
		let body = raw;
		if (match) {
			try {
				frontmatter = (parseYaml(match[1]) ?? {}) as Frontmatter;
			} catch {
				frontmatter = {};
			}
			body = raw.slice(match[0].length);
		}
		const slug = dir.split("/").pop() ?? dir;
		const name = typeof frontmatter.name === "string" && frontmatter.name.trim() ? frontmatter.name.trim() : slug;
		const description =
			typeof frontmatter.description === "string" && frontmatter.description.trim()
				? frontmatter.description.trim()
				: firstParagraph(body);
		return {
			name,
			description,
			slug,
			path,
			dir,
			references: await this.children(`${dir}/references`, dir),
			assets: await this.children(`${dir}/assets`, dir),
			body: body.trim(),
			mobileRestricted: RESTRICTED.test(raw),
		};
	}

	private async children(folder: string, skillDir: string): Promise<string[]> {
		if (!(await this.app.vault.adapter.exists(folder))) return [];
		const listing = await this.app.vault.adapter.list(folder);
		const prefix = `${skillDir}/`;
		return [...listing.files, ...listing.folders.flatMap((sub) => [sub])]
			.map((file) => (file.startsWith(prefix) ? file.slice(prefix.length) : file))
			.sort();
	}

	async find(nameOrSlug: string): Promise<SkillEntry | undefined> {
		const needle = nameOrSlug.trim().toLowerCase();
		const skills = await this.index();
		return (
			skills.find((skill) => skill.name.toLowerCase() === needle) ??
			skills.find((skill) => skill.slug.toLowerCase() === needle) ??
			skills.find((skill) => skill.name.toLowerCase().includes(needle))
		);
	}

	async readReference(skill: SkillEntry, relative: string): Promise<string> {
		const safe = relative.replace(/^\/+/, "");
		if (safe.includes("..")) throw new Error("Reference paths must stay inside the skill folder.");
		if (!skill.references.includes(safe) && !skill.assets.includes(safe)) throw new Error(`No such skill file: ${safe}`);
		return await this.app.vault.adapter.read(`${skill.dir}/${safe}`);
	}

	async importMarkdown(slug: string, markdown: string): Promise<SkillEntry> {
		const clean = slug.replace(/[^a-z0-9-_]/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
		if (!clean) throw new Error("Skill folder name is empty.");
		await this.app.vault.adapter.mkdir(this.root());
		const dir = `${this.root()}/${clean}`;
		if (!(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
		const path = `${dir}/SKILL.md`;
		await this.app.vault.adapter.write(path, markdown);
		this.invalidate();
		return await this.parse(path, dir);
	}
}

function firstParagraph(text: string): string {
	const paragraph = text
		.split(/\n\s*\n/)
		.map((part) => part.trim())
		.find((part) => part && !part.startsWith("#"));
	return (paragraph ?? text.trim().split("\n")[0] ?? "").slice(0, 300);
}
