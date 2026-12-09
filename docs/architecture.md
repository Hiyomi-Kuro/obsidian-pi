# Architecture

```
PiChatView (src/ui/chat.ts)
      │  snapshot / events
AgentController (src/agent.ts)
      │  official Agent + official Model registry
      ├── ProviderRegistry (src/providers/registry.ts)  → pi-ai adapters
      ├── SessionStore (src/sessions.ts)                 → JSONL in the vault
      ├── SkillLoader (src/skills.ts)                    → Pi/skills/*/SKILL.md
      ├── buildSystemPrompt / compactMessages (src/context.ts)
      └── Tool set (src/tools.ts)                        → VaultFs / MetadataCache / workspace
PermissionManager + VaultFs + network fetch (src/core.ts)
```

## Layers

- **Presentation** — `PiChatView` (Obsidian `ItemView`, plain DOM), settings tab, approval modal.
- **Application** — `AgentController` owns the live `Agent`, translates events into a snapshot, persists
  messages, keeps usage totals, handles abort/regenerate/fork.
- **Pi runtime** — `@earendil-works/pi-agent-core` `Agent` and `@earendil-works/pi-ai` `Models`; the agent loop,
  tool dispatch, retries and streaming are official code.
- **Compatibility** — `VaultFs` (adapter-based file IO), `createNetworkFetch` (fetch → requestUrl fallback),
  `SessionStore` (JSONL), `SkillLoader`.
- **Tools** — vault, editor, metadata, frontmatter, canvas, bases, skills.

## Request flow

1. `PiChatView.submit()` → `AgentController.send(text)`.
2. The controller builds (or reuses) an `Agent` with: system prompt from context builder, active model, tools
   filtered by the user's switches, current transcript.
3. `Agent.prompt()` runs the official loop: request → stream → tool calls → results → next request.
4. `options.fetch` is replaced by `createNetworkFetch`, so the WebView fetch is used when possible and
   Obsidian's `requestUrl` otherwise. Both return a standard `Response`.
5. Each `message_end`/`turn_end` appends new messages to the session JSONL. `agent_end` closes the run and
   updates token usage.

## Why a rebuild on model change

`Agent` snapshots the system prompt into a leading system message at construction. Because AGENTS.md and the
skills index can change between runs, the controller rebuilds the agent when the model key changes or when the
user starts a new session. The transcript is passed back in, so no history is lost.

## Failure behaviour

- Provider/auth errors surface as an assistant message with `stopReason: "error"` (pi-ai contract) and render in
  the chat as an error block.
- A failed `requestUrl` fallback is logged in the diagnostics command (URL only, never headers or bodies).
- A torn JSONL line is skipped on load; earlier messages survive.
