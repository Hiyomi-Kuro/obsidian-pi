---
name: obsidian-markdown
description: Write and edit Obsidian Flavored Markdown correctly: wikilinks, embeds, callouts, properties, tags.
---

# Obsidian Markdown

Use this skill whenever you author or restructure notes.

## Structure

- The note title is usually the H1. Do not repeat it in frontmatter unless the vault does that already.
- One idea per note; split long notes and link them with `[[wikilinks]]`.
- Use `##` for sections, `###` for sub-sections. Do not skip levels.

## Links and embeds

- Internal link: `[[Note name]]`, alias `[[Note name|label]]`, heading `[[Note#Heading]]`, block `[[Note#^block-id]]`.
- Embed: `![[Note]]`, `![[image.png]]`, `![[Note#Heading]]`.
- Link to a file that does not exist yet deliberately; it becomes a placeholder.

## Callouts

```markdown
> [!note] Title
> Body.

> [!warning]- Collapsed warning
> Body.
```

Types: note, abstract, info, todo, tip, success, question, warning, failure, danger, bug, example, quote.

## Properties (frontmatter)

```yaml
---
aliases: [Alt name]
tags: [project, research]
created: 2026-12-10
status: active
related: "[[Other note]]"
---
```

- Dates as `YYYY-MM-DD`, booleans as `true`/`false`, numbers unquoted.
- Use arrays for multi-value properties.
- Prefer `update_frontmatter` / `add_property` tools over rewriting the block by hand.

## Tags

Inline `#project/research` for hierarchy. Do not duplicate the same tag in frontmatter and inline.
