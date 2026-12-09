---
name: obsidian-bases
description: Create and edit Obsidian Bases (.base) files: filters, properties, formulas, summaries, views.
---

# Obsidian Bases

A `.base` file is YAML describing a database view over notes.

```yaml
filters:
  and:
    - 'status == "active"'
    - 'file.hasTag("project")'
properties:
  status:
    displayName: Status
formulas:
  days_left: 'due - today()'
views:
  - type: table
    name: Active projects
    order:
      - file.name
      - status
      - formula.days_left
```

## Notes

- `filters` is a string, or an object with exactly one of `and` / `or` / `not`.
- `properties` maps property ids to display config.
- `formulas` and `summaries` map names to expressions.
- `views` entries need `type` and `name`; `order` controls columns.
- Keep expressions quoted when they contain YAML-sensitive characters.
- Run `validate_base` before saving; the tool rejects unknown top-level keys as warnings, malformed views as errors.
