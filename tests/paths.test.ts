import { describe, expect, it } from "vitest";
import { globToRegExp, isProtectedPath, PathError, toFolderPath, toVaultPath } from "../src/core";

describe("toVaultPath", () => {
	it("normalizes separators and dots", () => {
		expect(toVaultPath("Notes\\sub\\..\\idea.md")).toBe("Notes/idea.md");
		expect(toVaultPath("./a//b.md")).toBe("a/b.md");
	});

	it("rejects escapes and absolute paths", () => {
		expect(() => toVaultPath("../secret.md")).toThrow(PathError);
		expect(() => toVaultPath("a/../../b.md")).toThrow(PathError);
		expect(() => toVaultPath("/etc/passwd")).toThrow(PathError);
		expect(() => toVaultPath("C:\\Windows\\win.ini")).toThrow(PathError);
		expect(() => toVaultPath("https://example.com/a.md")).toThrow(PathError);
		expect(() => toVaultPath("  ")).toThrow(PathError);
	});

	it("keeps the vault root out of file paths but allows it for folders", () => {
		expect(() => toVaultPath(".")).toThrow(PathError);
		expect(toFolderPath(".")).toBe("");
		expect(toFolderPath("")).toBe("");
	});
});

describe("isProtectedPath", () => {
	it("blocks Obsidian internals and configured extras", () => {
		expect(isProtectedPath(".obsidian/plugins/x/data.json")).toBe(true);
		expect(isProtectedPath(".git/config")).toBe(true);
		expect(isProtectedPath("Pi/sessions/a.jsonl", { configDir: ".obsidian", extra: ["Pi/sessions"] })).toBe(true);
		expect(isProtectedPath("Notes/a.md", { configDir: ".obsidian" })).toBe(false);
	});
});

describe("globToRegExp", () => {
	it("matches ** across folders and * within one", () => {
		expect(globToRegExp("**/*.md").test("a/b/c.md")).toBe(true);
		expect(globToRegExp("**/*.md").test("c.md")).toBe(true);
		expect(globToRegExp("Notes/*.md").test("Notes/a.md")).toBe(true);
		expect(globToRegExp("Notes/*.md").test("Notes/sub/a.md")).toBe(false);
	});

	it("escapes regex characters", () => {
		expect(globToRegExp("a(b).md").test("a(b).md")).toBe(true);
	});
});
