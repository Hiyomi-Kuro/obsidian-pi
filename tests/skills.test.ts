import { describe, expect, it } from "vitest";
import { SkillLoader } from "../src/skills";
import { createFakeApp } from "./helpers/fake-app";

const SKILL = `---
name: note-organizer
description: Reorganize notes into folders and add backlinks.
---

# Note organizer

1. Read the note.
2. Move it.
`;

describe("SkillLoader", () => {
	it("indexes SKILL.md files with frontmatter", async () => {
		const { app } = createFakeApp({
			files: {
				"Pi/skills/note-organizer/SKILL.md": SKILL,
				"Pi/skills/note-organizer/references/example.md": "example",
			},
		});
		const loader = new SkillLoader(app, () => "Pi");
		const skills = await loader.index();
		expect(skills).toHaveLength(1);
		expect(skills[0].name).toBe("note-organizer");
		expect(skills[0].description).toContain("Reorganize");
		expect(skills[0].references).toContain("references/example.md");
		expect(skills[0].mobileRestricted).toBe(false);
	});

	it("finds skills by name and reads reference files", async () => {
		const { app } = createFakeApp({
			files: {
				"Pi/skills/note-organizer/SKILL.md": SKILL,
				"Pi/skills/note-organizer/references/example.md": "example body",
			},
		});
		const loader = new SkillLoader(app, () => "Pi");
		const skill = await loader.find("note-organizer");
		expect(skill).toBeDefined();
		const content = await loader.readReference(skill!, "references/example.md");
		expect(content).toBe("example body");
		await expect(loader.readReference(skill!, "../secret.md")).rejects.toThrow();
	});

	it("flags skills that depend on shell tooling", async () => {
		const { app } = createFakeApp({
			files: {
				"Pi/skills/build/SKILL.md": "---\nname: build\ndescription: build with npm\n---\nRun npm build.\n",
			},
		});
		const loader = new SkillLoader(app, () => "Pi");
		const skills = await loader.index();
		expect(skills[0].mobileRestricted).toBe(true);
	});

	it("imports a skill from markdown", async () => {
		const { app } = createFakeApp();
		const loader = new SkillLoader(app, () => "Pi");
		const skill = await loader.importMarkdown("My Skill!", SKILL);
		expect(skill.slug).toBe("my-skill");
		expect((await loader.index())[0].name).toBe("note-organizer");
	});
});
