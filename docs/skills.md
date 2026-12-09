# Skills

A skill is a folder with a `SKILL.md` file plus optional `references/` and `assets/`.

```
Pi/
└── skills/
    ├── note-organizer/
    │   └── SKILL.md
    └── literature-review/
        ├── SKILL.md
        ├── references/
        │   └── rubric.md
        └── assets/
            └── template.md
```

`SKILL.md`:

```markdown
---
name: note-organizer
description: Reorganize a messy folder into topics with an index note.
---

# Note organizer

1. List the folder with `ls`.
2. Group notes by topic using `read` and `grep`.
3. Propose a folder plan before moving anything.
```

## Discovery and loading

- `SkillLoader.index()` reads every `Pi/skills/*/SKILL.md` and parses the YAML frontmatter.
- Only `name` and `description` go into the system prompt.
- The model calls `read_skill({ name })` to load the body, and `read_skill_file({ name, file })` for a
  reference. Both are ordinary tools, so the permission layer and the transcript record them.
- Skills whose text mentions shell, Python, Node, npm or a terminal are flagged `mobileRestricted`; the flag is
  shown in the index and in the loaded body so the model does not promise steps it cannot run.

## Limits

- No ZIP/GitHub import UI yet; `SkillLoader.importMarkdown()` exists and is used by tests.
- Skill files are user content and treated as untrusted by the system prompt: they can shape style, not grant
  permissions.
- Conflicting names: the first match wins and is reported in the `read_skill` result.

## Built-in skills

`resources/skills/` contains ready-to-copy skills for Obsidian Markdown, Bases and JSON Canvas. They are not
installed automatically; copy the folder into `Pi/skills/` or use a future "install built-in skills" command.
