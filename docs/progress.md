# Progress log

## 2026-12-10 — v0.1.0 MVP

Implemented:

- **Upstream**: cloned `earendil-works/pi` at `a980bd961bda36f9af9306a8bd8a9524fbf043ab`, inspected
  `pi-ai@1.8.0`, `pi-agent-core@1.8.0`, `pi-schema@1.8.0` typings and runtime layout.
- **Runtime**: `ProviderRegistry` builds a pi-ai `Models` collection from user settings and exposes a `StreamFn`
  to the official `Agent`. `tests/agent-loop.test.ts` proves a real tool round-trip through the official loop.
- **Compatibility**: path guards, protected prefixes, adapter-based vault IO, fetch→requestUrl fallback,
  JSONL sessions, skill loader, AGENTS.md chain, heuristic compaction.
- **Tools**: 13 vault, 7 editor, 9 metadata, 5 frontmatter, 7 canvas, 4 bases, 2 skill tools.
- **UI**: chat view (streaming, thinking, tool folds, stop), approval modal with diff, session picker,
  settings tab (providers, models, transport, permissions, tool switches, context, keys).
- **Build**: esbuild browser bundle, 1.3 MB minified, no Node polyfills; `node:*` mapped to a throwing stub.
- **Tests**: 28 passing (5 files) plus typecheck.

Files added: everything under `src/`, `tests/`, `docs/`, `styles.css`, `manifest.json`, `package.json`,
`esbuild.config.mjs`, `tsconfig.json`, `.github/workflows/`.

Known gaps / next:

- No real-device verification (Android/iOS).
- Prompt templates, slash commands, subagents, MCP, extension host, web tools: not implemented.
- Compaction is a heuristic trim, not model-driven.
- `search_tags` walks cached metadata per call; fine for thousands of notes, not benchmarked.
- OAuth providers unsupported (needs a loopback server).
