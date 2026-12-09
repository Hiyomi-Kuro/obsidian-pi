# Tools

All tools take vault-relative paths. Absolute paths, `..` escapes, URLs and `.obsidian/**` are rejected before a
tool runs. Mutating tools go through `PermissionManager.request()`.

## Vault

| Tool | Arguments | Notes |
| --- | --- | --- |
| `read` | `path`, `offset?`, `limit?` | line-numbered output, truncates to the configured budget |
| `write` | `path`, `content` | creates parents; records an undo entry |
| `append` | `path`, `content` | creates the file when missing |
| `edit` | `path`, `edits[{oldText,newText}]` | each `oldText` must be unique; atomic (validated before any write) |
| `ls` | `path?`, `recursive?` | folders first |
| `find` | `pattern`, `maxResults?` | glob (`**/*.md`) or substring |
| `grep` | `pattern`, `path?`, `regex?`, `caseSensitive?`, `maxMatches?` | `path:line: text`, text files only |
| `mkdir` | `path` | parents included |
| `move` / `rename` | `from`, `to` | same implementation, different labels |
| `copy` | `from`, `to` | text files |
| `trash` | `path` | system trash on desktop, vault trash on mobile, always confirmed |
| `file_info` | `path` | size, timestamps, extension |

## Editor

`get_active_note`, `get_active_selection`, `get_cursor_position`, `replace_selection`, `insert_at_cursor`,
`open_note`, `get_open_notes`.

These read the live editor buffer (unsaved changes included) and write through the editor so the user's undo
stack keeps working. Saves happen immediately after the edit.

## Metadata (read-only, uses Obsidian's index)

`get_backlinks`, `get_outlinks`, `get_unresolved_links`, `get_note_tags`, `search_tags`, `find_related_notes`,
`get_note_headings`, `get_note_blocks`, `get_note_outline`.

No reindexing is performed; everything comes from `metadataCache` and `resolvedLinks`. `search_tags` walks
cached file metadata (memory only, no disk reads).

## Frontmatter

`get_frontmatter`, `update_frontmatter`, `add_property`, `remove_property`, `query_properties`.

Writes use `fileManager.processFrontMatter`, so YAML types (dates, numbers, booleans, arrays, links) survive.
Dot paths (`aliases.0`) are supported by `add_property`.

## Canvas (JSON Canvas 1.0)

`read_canvas`, `create_canvas`, `add_canvas_node`, `update_canvas_node`, `remove_canvas_node`,
`add_canvas_edge`, `validate_canvas`.

Validation covers: node ids unique, known node types, required payload per type, numeric geometry, edges
referencing existing nodes. `remove_canvas_node` also drops dangling edges.

## Bases

`read_base`, `create_base`, `edit_base`, `validate_base`.

Bases files are YAML. Validation checks known top-level keys, `views[]` type/name, formula values and the
`filters` shape (`and`/`or`/`not`).

## Skills

`read_skill`, `read_skill_file` — progressive disclosure, see `docs/skills.md`.

## Design rules

- Every mutating tool calls `permissions.request()` **before** writing and returns an error result when denied.
- Every mutation is recorded in `ChangeJournal` and can be undone with the `Undo last agent change` command.
- Tool output is truncated to `maxToolResultChars` (default 20 000) to protect the context window.
- Tools never throw for expected failures; they return `isError: true` with a readable message.
