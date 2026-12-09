---
name: json-canvas
description: Read and edit Obsidian .canvas files (JSON Canvas 1.0) with the canvas tools.
---

# JSON Canvas

A `.canvas` file is JSON with `nodes` and `edges`.

```json
{
  "nodes": [
    { "id": "n1", "type": "text", "x": 0, "y": 0, "width": 250, "height": 120, "text": "Idea" }
  ],
  "edges": [
    { "id": "e1", "fromNode": "n1", "toNode": "n2", "fromSide": "right", "toSide": "left" }
  ]
}
```

## Node types

- `text` — `text` required.
- `file` — `file` is a vault path; optional `subpath` like `#Heading`.
- `link` — `url` required.
- `group` — `label` and a large geometry; contains other nodes by position.

## Rules

- `id` must be unique and stable; the tools generate one when omitted.
- `x`/`y` are canvas coordinates, `width`/`height` in pixels. Leave 40–60 px gaps.
- Edges reference node ids; `fromSide`/`toSide` are `top`/`right`/`bottom`/`left`.
- Always run `validate_canvas` after a multi-node edit.
- Prefer `add_canvas_node` / `add_canvas_edge` over rewriting the whole file.
