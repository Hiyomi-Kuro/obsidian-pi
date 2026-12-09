# Changelog

## 0.1.0 — 2026-12-10

First working MVP.

### Added

- Official Pi agent loop (`@earendil-works/pi-agent-core` 1.8.0) inside an Obsidian plugin.
- Provider registry built on `@earendil-works/pi-ai` 1.8.0 with four adapter dialects: OpenAI Responses,
  OpenAI Completions, Anthropic Messages, Google Generative AI.
- Provider presets for OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, OpenCode Go, Ollama, LM Studio and
  generic compatible endpoints; custom base URL, headers and model ids.
- Network transport with streaming WebView fetch and buffered `requestUrl` fallback (auto / web / requestUrl).
- Chat view: streaming markdown, thinking blocks, tool call/result rendering, stop, regenerate, session picker.
- Tools: 13 vault, 7 editor, 9 metadata, 5 frontmatter, 7 canvas, 4 bases, 2 skills.
- Permission modes (read-only / confirm / auto), approval modal with diff preview, undo of the last change.
- JSONL sessions under `Pi/sessions/` with rename, fork, export.
- Skills loader with progressive disclosure (`Pi/skills/*/SKILL.md`).
- AGENTS.md discovery (root + folder chain) and heuristic context compaction.
- CI workflow (typecheck, test, build), release workflow, Dependabot, issue templates.
- Tests: 28 cases including an end-to-end agent loop test with a fake SSE provider.

### Known limitations

- No real-device verification yet.
- No prompt templates, slash commands, subagents, MCP, web tools or extension host.
- Compaction is a local heuristic, not the model-driven Pi implementation.
- OAuth provider login is not supported.
