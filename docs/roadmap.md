# Roadmap

## Phase 0 — research and validation ✅

- Official Pi cloned and read (`a980bd96`), package APIs verified against `dist/*.d.ts`.
- Browser bundle validated with esbuild `platform=browser`.
- Official agent loop validated end-to-end with a fake SSE provider (`tests/agent-loop.test.ts`).

## Phase 1 — usable MVP ✅ (v0.1.0)

- Plugin loads on desktop and mobile (`isDesktopOnly: false`).
- Provider + model configuration, key storage, per-provider transport.
- Chat view with streaming (or buffered fallback), thinking/tool rendering, stop.
- Vault tools: read/write/edit/append/ls/find/grep/mkdir/move/rename/copy/trash/file_info.
- Editor and metadata tools.
- JSONL sessions with resume and rename.
- Permission modes, approval modal with diff preview, undo.
- Unit + integration tests, CI workflow.

## Phase 2 — knowledge base depth (next)

- Prompt templates (`Pi/prompts/*.md`) and slash commands in the composer.
- Session search UI, export to note, branch tree view.
- Model-driven compaction using a cheap summarisation request.
- Skills import from ZIP/GitHub with a source-and-risk prompt.
- Built-in skill installer command.
- Frontmatter query language (beyond property equality).

## Phase 3 — agent extensions

- Subagents with independent context and tool allowlists.
- Remote MCP (streamable HTTP / SSE), tool discovery and per-tool switches.
- Web search/fetch tools with a provider-agnostic configuration.
- Extension API for in-vault JS with explicit trust prompts.

## Phase 4 — release hardening

- Real-device Android/iOS verification.
- Performance measurements on large vaults (startup, search, memory).
- Community plugin submission (repo layout, description, screenshots).
- Security review of the permission surface.
