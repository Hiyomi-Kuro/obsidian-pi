import type { App } from "obsidian";
import { TFile, TFolder } from "obsidian";
import { isProtectedPath, toFolderPath, toVaultPath, type ProtectionOptions } from "./paths";

export interface DirEntry {
	name: string;
	path: string;
	type: "file" | "folder";
	size?: number;
	mtime?: number;
}

/**
 * Vault file access. `app.vault.adapter` exists on desktop and mobile, so this
 * module never imports Node's `fs`.
 */
export class VaultFs {
	constructor(
		private readonly app: App,
		private readonly protection: () => ProtectionOptions,
	) {}

	private assertReadable(path: string): void {
		if (isProtectedPath(path, this.protection())) throw new Error(`${path} is protected.`);
	}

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
		this.assertReadable(target);
		const file = this.app.vault.getAbstractFileByPath(target);
		if (file instanceof TFile) return await this.app.vault.read(file);
		return await this.app.vault.adapter.read(target);
	}

	async writeText(path: string, content: string): Promise<void> {
		const target = toVaultPath(path);
		const folder = target.includes("/") ? target.slice(0, target.lastIndexOf("/")) : "";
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
			entries.push({ name: file.split("/").pop() ?? file, path: file, type: "file", size: stat?.size, mtime: stat?.mtime });
		}
		for (const sub of listing.folders) {
			if (isProtectedPath(sub, this.protection())) continue;
			entries.push({ name: sub.split("/").pop() ?? sub, path: sub, type: "folder" });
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
		const targetFolder = to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "";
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
