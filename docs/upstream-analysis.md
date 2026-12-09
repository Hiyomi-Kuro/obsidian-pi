# Upstream analysis

Snapshot date: 2026-12-10. Everything below was checked against source, not assumed.

## Official Pi

- Repository: https://github.com/earendil-works/pi
- Commit inspected: `a980bd961bda36f9af9306a8bd8a9524fbf043ab`
- Monorepo layout: `packages/{ai,agent,coding-agent,schema,mcp,codemode,durable,env,tui,chord,telemetry,evals}`
- License: MIT (packages carry the author's MIT notice; see THIRD_PARTY_NOTICES)

Published packages used at runtime:

| Package | Version | Role here |
| --- | --- | --- |
| `@earendil-works/pi-ai` | 1.8.0 | provider adapters, `Models` registry, message types, SSE/stream plumbing |
| `@earendil-works/pi-agent-core` | 1.8.0 | `Agent`, `agentLoop`, tool execution, events, steering/abort, compaction hooks |
| `@earendil-works/pi-schema` | 1.8.0 | transitive: JSON-schema validation of tool arguments |

`@earendil-works/pi-coding-agent` (1.8.0) is the desktop CLI. It depends on `cross-spawn`, `quickjs-wasi`,
`undici`, `@silvia-odwyer/photon-node`, TUI packages and Node built-ins, so it is **not** embedded. Its
session format and tool semantics were used as the reference, not its code paths.

### What the API actually looks like (verified against `dist/*.d.ts`)

- `new Agent({ streamFn, initialState: { systemPrompt, model, thinkingLevel, tools, messages },
  convertToLlm, transformContext, getApiKey, toolExecution, sessionId, beforeToolCall, afterToolCall })`
- `agent.prompt(text | AgentMessage[])`, `agent.continue()`, `agent.abort()`, `agent.waitForIdle()`,
  `agent.subscribe(event => …)`, `agent.state.{messages,tools,isStreaming,streamingMessage,pendingToolCalls}`
- Events: `agent_start`, `turn_start`, `message_start`, `message_update`, `message_end`, `tool_execution_*`,
  `turn_end`, `agent_end`
- `createModels()` → `MutableModels`; `createProvider({ id, baseUrl, headers, auth, models, api })`;
  `models.streamSimple(model, context, options)` where `options.fetch` is `typeof fetch`.
- `Provider.auth.apiKey.resolve({ ctx, credential, signal })` is the extension point for our own keys.
- Transcript: the system prompt and tool declarations live in the leading `system` message; `TranscriptContext`
  is produced only by `normalizeContext()`.
- Compaction: `Agent` exposes `transformContext(messages, signal)` so a host can prune or summarise before each
  request. `pi-coding-agent` implements model-driven compaction on top of it.

### Browser/mobile findings

- The pi-ai adapters use `globalThis.fetch` and read `response.body.getReader()`, i.e. standard web streams.
  That works in Obsidian's desktop Chromium and in Android WebView / iOS WKWebView.
- `node:fs`, `node:crypto`, `node:http` appear only in `auth/oauth/*`, `cli.js` and the Bun
  `/proc/self/environ` fallback. All are optional paths; the OAuth and CLI entry points are not imported here.
  The Bun fallback is wrapped in `typeof process === "undefined"` and a `try/catch`.
- `process.env` is read through a guard, so a missing `process` does not throw.
- Bundling the three chat adapters used here (openai-completions, openai-responses, anthropic-messages,
  google-generative-ai) with esbuild `platform=browser` produces a 1.3 MB minified `main.js`; it needs no Node
  polyfills. Node built-ins are mapped to a module that throws, so an accidental desktop-only call fails loudly
  instead of silently doing nothing.

## Reference projects

| Project | Commit/branch checked | License | What was taken |
| --- | --- | --- | --- |
| `lhr0909/pi-obsidian` | `master`, last push 2026-05-09 | 0BSD (`package.json`) | Proof that pi-agent-core runs in a mobile Obsidian plugin; layout ideas for vault tools and JSONL sessions. No code copied. |
| `YoungSx/piem` | `master`, last push 2026-10-30 | MIT | UX patterns for a mobile-first side panel; compaction/context ideas. No code copied. |
| `obsidianmd/obsidian-sample-plugin` | current | MIT | Project conventions (manifest, esbuild, `isDesktopOnly`, release assets). |
| `obsidianmd/obsidian-skills` | current | MIT | Skill format (`SKILL.md` + frontmatter) used by the loader. |
| `TfTHacker/obsidian42-brat` | current | MIT | Release layout: `main.js`, `manifest.json`, `styles.css` at the tag root. |

`pi-harness`, `Aether`, `pi-web-access`, `obsidian-copilot`, `smart-connections`, `obsidian-tasks` were read for
feature ideas only. None of their code is included.

## Decisions taken from this research

1. **Reuse the loop, not a re-implementation.** `Agent` from pi-agent-core drives every request; the plugin
   supplies `streamFn`, tools, context and persistence.
2. **Do not embed `pi-coding-agent`.** Its Bash/TUI/Node dependencies cannot run in a WebView, and shipping a
   stub would be dishonest. Its session/compaction semantics are mirrored instead.
3. **Build providers with `createProvider`.** The plugin registers one Pi provider per user-configured provider
   so base URL, headers and keys are fully user-controlled.
4. **Transport abstraction at the `fetch` boundary.** `options.fetch` is a supported extension point, so
   streaming and `requestUrl` fallback live in one place.
5. **Skip OAuth.** The desktop flows need a loopback HTTP server. Not reachable on mobile; API keys are used.
