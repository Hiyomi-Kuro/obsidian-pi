# AGENTS.md — Obsidian Pi

Instructions for any coding agent continuing this project. Read this before touching code.

## Goal

Ship an Obsidian plugin that runs the **official Pi agent loop**
(`@earendil-works/pi-agent-core`) against a vault, on Android/iOS as well as desktop.

## Non-negotiables

1. **Do not write your own agent loop.** Use `Agent` from pi-agent-core. If an API is missing, adapt around it.
2. **No `isDesktopOnly`.** Any new runtime import must work in a WebView. `node:*` imports are mapped to a
   throwing stub in `esbuild.config.mjs`; do not add polyfills that pretend to work.
3. **No shell, no fake tools.** Every tool must actually do what it claims, or not exist.
4. **Permissions are code, not prompt.** All mutations go through `PermissionManager.request()`.
5. **Never claim a capability that is not tested.** Document gaps in `docs/pi-compatibility.md`.

## Layout

```
src/
  main.ts                 plugin lifecycle, commands, wiring
  types.ts                settings, presets, defaults, normalisation
  core.ts                 paths, permissions, VaultFs, network fetch
  providers/registry.ts   pi-ai Models + provider construction + model list
  agent.ts                BackupService + AgentController (owns the Agent)
  tools.ts                all tools + registry (single file on purpose)
  context.ts              system prompt, AGENTS.md chain, compaction
  sessions.ts             JSONL session store
  skills.ts               SKILL.md loader
  util.ts                 token estimate, diff, truncate
  ui/chat.ts              chat view, approval modal, session modal
  ui/settings.ts          settings tab
tests/                    vitest suite (obsidian is mocked)
docs/                     architecture, compatibility, tools, security, testing…
```

`tools.ts` is intentionally one file: tools share schema helpers and the permission plumbing, and splitting it
made the module cycle-prone. Split only along the existing section markers.

## Commands

```bash
npm install
npm run typecheck     # tsc --noEmit
npm test              # vitest run
npm run dev           # watch build
npm run build         # typecheck + production bundle
```

Release assets: `main.js`, `manifest.json`, `styles.css`.

## Hard-won details

- `Agent` snapshots the system prompt at construction. Rebuild it when the model or prompt changes
  (`AgentController.buildAgent`).
- `agent.state.messages` includes the leading system message; filter `role !== "system"` before persisting.
- pi-ai adapters need `response.body.getReader()`; `requestUrl` returns text, so wrap it in a real `Response`.
- `options.fetch` is the supported injection point — keep all transport logic in `createNetworkFetch`.
- Tool `parameters` are plain JSON Schema; pi-schema validates arguments, so keep `required` honest.
- `data.json` sits in the vault. Keys are only persisted when `rememberKeys` is on.
- The Obsidian typings in use do **not** have `metadataCache.getTags()` or `getBacklinksForFile()`; derive tags
  and backlinks from `resolvedLinks` / cached frontmatter.

## Testing rules

- Every tool that touches the vault needs a test against `tests/helpers/fake-app.ts`.
- `tests/agent-loop.test.ts` is the contract test with Pi: if it fails, the upstream API changed. Fix the
  integration; do not replace the loop.
- Real device testing cannot be faked. Mark it "not device-verified" until someone runs it.

## Current status (2026-12-10)

Phase 1 complete: plugin builds (1.3 MB), 28 tests pass, typecheck clean. Open work is listed in
`docs/roadmap.md` — prompt templates, subagents, MCP, web tools, extension host.
