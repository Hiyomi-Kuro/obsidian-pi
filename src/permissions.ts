import { isUnder, isProtectedPath, toVaultPath, type ProtectionOptions } from "./paths";
import type { PermissionMode } from "./types";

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
 * Every tool that touches the vault goes through here.
 *
 * - read-only blocks all mutations,
 * - confirm asks the UI before a mutation,
 * - auto applies mutations inside the allowlist without asking, but still asks
 *   for deletions and for writes outside the allowlist.
 */
export class PermissionManager {
	private handler: ApprovalHandler | null = null;
	private notices: (message: string) => void;

	constructor(
		private readonly getPolicy: () => Policy,
		notify: (message: string) => void = () => {},
	) {
		this.notices = notify;
	}

	setApprovalHandler(handler: ApprovalHandler | null): void {
		this.handler = handler;
	}

	private policy(): Policy {
		return this.getPolicy();
	}

	canRead(rawPath: string): string {
		const path = toVaultPath(rawPath);
		if (isProtectedPath(path, this.policy().protection)) {
			throw new PermissionDeniedError(`${path} is protected: it holds vault or plugin internals.`);
		}
		const folders = this.policy().readableFolders;
		if (folders.length > 0 && !folders.some((folder) => isUnder(path, folder))) {
			throw new PermissionDeniedError(`${path} is outside the readable folders configured in settings.`);
		}
		return path;
	}

	assertWritable(rawPath: string): string {
		const path = toVaultPath(rawPath);
		if (isProtectedPath(path, this.policy().protection)) {
			throw new PermissionDeniedError(`${path} is protected: it holds vault or plugin internals.`);
		}
		if (this.policy().mode === "read-only") {
			throw new PermissionDeniedError("The permission mode is read-only; mutations are disabled.");
		}
		return path;
	}

	isInsideWriteAllowlist(path: string): boolean {
		const folders = this.policy().writableFolders;
		if (folders.length === 0) return true;
		return folders.some((folder) => isUnder(path, folder));
	}

	async request(request: PermissionRequest): Promise<boolean> {
		if (request.risk !== "network" && this.policy().mode === "read-only") {
			throw new PermissionDeniedError("The permission mode is read-only; mutations are disabled.");
		}
		if (request.path) this.assertWritable(request.path);

		const needsPrompt =
			this.policy().mode === "confirm" ||
			request.risk === "delete" ||
			(request.path !== undefined && !this.isInsideWriteAllowlist(request.path));
		if (!needsPrompt) return true;

		if (!this.handler) {
			this.notices(`Blocked ${request.tool}: open the Obsidian Pi chat to approve changes.`);
			return false;
		}
		try {
			return await this.handler(request);
		} catch (error) {
			this.notices(`Approval failed: ${error instanceof Error ? error.message : String(error)}`);
			return false;
		}
	}
}
