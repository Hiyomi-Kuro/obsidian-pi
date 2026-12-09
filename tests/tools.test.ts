import { describe, expect, it } from "vitest";
import { ChangeJournal, createToolSet, parseBase, parseCanvas, validateBase, validateCanvas } from "../src/tools";
import { PermissionManager, VaultFs, type Policy } from "../src/core";
import { SkillLoader } from "../src/skills";
import { createFakeApp } from "./helpers/fake-app";
import type { ToolServices } from "../src/tools";
import { DEFAULT_SETTINGS } from "../src/types";

function servicesFor(files: Record<string, string> = {}, policy: Partial<Policy> = {}) {
	const { app, adapter } = createFakeApp({ files });
	const protection = { configDir: ".obsidian", extra: [".obsidian/plugins/obsidian-pi"] };
	const permissions = new PermissionManager(() => ({
		mode: "auto",
		readableFolders: [],
		writableFolders: [],
		protection,
		...policy,
	}));
	const settings = () => ({ ...DEFAULT_SETTINGS, permissionMode: "auto" as const, dataDir: "Pi" });
	const services: ToolServices = {
		app,
		fs: new VaultFs(app, () => protection),
		permissions,
		skills: new SkillLoader(app, () => "Pi"),
		changes: new ChangeJournal(),
		settings,
	};
	return { services, app, adapter, permissions };
}

function tool(services: ToolServices, name: string) {
	const found = createToolSet(services).find((entry) => entry.name === name);
	if (!found) throw new Error(`tool ${name} missing`);
	return found;
}

describe("vault tools", () => {
	it("reads with line numbers and offset", async () => {
		const { services } = servicesFor({ "notes/a.md": "one\ntwo\nthree\n" });
		const result = await tool(services, "read").execute("1", { path: "notes/a.md", offset: 2, limit: 1 });
		const text = (result.content[0] as { text: string }).text;
		expect(text).toContain("2\ttwo");
		expect(text).not.toContain("three");
	});

	it("writes, edits and records changes", async () => {
		const { services, adapter } = servicesFor({ "notes/a.md": "hello world" });
		await tool(services, "write").execute("1", { path: "notes/b.md", content: "new note" });
		expect(adapter.files.get("notes/b.md")).toBe("new note");

		const edit = await tool(services, "edit").execute("2", {
			path: "notes/a.md",
			edits: [{ oldText: "world", newText: "there" }],
		});
		expect(edit.isError).toBeUndefined();
		expect(adapter.files.get("notes/a.md")).toBe("hello there");
		expect(services.changes.all()).toHaveLength(2);
	});

	it("refuses an ambiguous edit", async () => {
		const { services, adapter } = servicesFor({ "a.md": "x x" });
		const result = await tool(services, "edit").execute("1", { path: "a.md", edits: [{ oldText: "x", newText: "y" }] });
		expect(result.isError).toBe(true);
		expect(adapter.files.get("a.md")).toBe("x x");
	});

	it("blocks protected paths", async () => {
		const { services } = servicesFor({ ".obsidian/plugins/other/data.json": "{}" });
		const result = await tool(services, "read").execute("1", { path: ".obsidian/plugins/other/data.json" });
		expect(result.isError).toBe(true);
	});

	it("blocks path traversal", async () => {
		const { services } = servicesFor({ "a.md": "x" });
		const result = await tool(services, "read").execute("1", { path: "../outside.md" });
		expect(result.isError).toBe(true);
	});

	it("enforces read-only mode for writes", async () => {
		const { services, adapter } = servicesFor({ "a.md": "x" }, { mode: "read-only" });
		const result = await tool(services, "write").execute("1", { path: "a.md", content: "y" });
		expect(result.isError).toBe(true);
		expect(adapter.files.get("a.md")).toBe("x");
	});

	it("asks for approval in confirm mode and honours a denial", async () => {
		const { services, permissions, adapter } = servicesFor({ "a.md": "x" }, { mode: "confirm" });
		permissions.setApprovalHandler(async () => false);
		const result = await tool(services, "write").execute("1", { path: "a.md", content: "y" });
		expect(result.isError).toBe(true);
		expect(adapter.files.get("a.md")).toBe("x");
	});

	it("greps and finds", async () => {
		const { services } = servicesFor({ "a.md": "alpha\nbeta", "b/c.md": "alpha again" });
		const grep = await tool(services, "grep").execute("1", { pattern: "alpha" });
		expect((grep.content[0] as { text: string }).text).toContain("a.md:1");
		const find = await tool(services, "find").execute("2", { pattern: "**/*.md" });
		expect((find.content[0] as { text: string }).text.split("\n")).toHaveLength(2);
	});
});

describe("canvas", () => {
	it("parses and validates a canvas", () => {
		const canvas = parseCanvas(
			JSON.stringify({
				nodes: [{ id: "n1", type: "text", x: 0, y: 0, width: 200, height: 100, text: "hi" }],
				edges: [],
			}),
			"a.canvas",
		);
		expect(validateCanvas(canvas)).toEqual([]);
	});

	it("reports a dangling edge", () => {
		const canvas = parseCanvas(JSON.stringify({ nodes: [], edges: [{ id: "e1", fromNode: "ghost", toNode: "n1" }] }), "a.canvas");
		expect(validateCanvas(canvas)).toHaveLength(2);
	});
});

describe("bases", () => {
	it("parses YAML and validates views", () => {
		const config = parseBase("views:\n  - type: table\n    name: All\n", "a.base");
		expect(Array.isArray(config.views)).toBe(true);
		expect(validateBase(config)).toEqual([]);
	});

	it("reports a missing view name", () => {
		expect(validateBase({ views: [{ type: "table" } as never] }).join()).toContain("name");
	});

	it("warns about an unknown top-level key", () => {
		expect(validateBase({ nope: 1 }).join()).toContain("Unknown");
	});
});
