# Pi compatibility matrix

Legend: ✅ works through official Pi code · 🟡 implemented here with documented differences · ❌ not available

| Capability | Status | Notes |
| --- | --- | --- |
| Agent loop | ✅ | `Agent` from `@earendil-works/pi-agent-core`; not reimplemented |
| Tool calling | ✅ | same loop, JSON-schema validated by pi-schema |
| Model providers | 🟡 | official adapters, user-supplied base URL/key; no OAuth |
| Thinking level | ✅ | passed to adapters as `reasoning` |
| Streaming | 🟡 | streaming when the WebView fetch is allowed; buffered fallback via `requestUrl` |
| Context compaction | 🟡 | `transformContext` hook with a heuristic trim, not the model-driven summary |
| Session tree | 🟡 | JSONL + `parentId`/`forkPoint`; not byte-identical to `pi-coding-agent` |
| Session fork | 🟡 | copies a message prefix into a new session file |
| AGENTS.md | ✅/🟡 | root + folder chain, capped at 8 KB per file; no `~/.pi` global file |
| Skills | 🟡 | `SKILL.md` discovery, progressive disclosure; `read_skill_file` for references |
| Prompt templates | ❌ | not wired to the UI yet (`Pi/prompts` reserved) |
| Extensions | ❌ | desktop extension API is not portable to a WebView; not attempted |
| Slash commands | ❌ | planned |
| Subagents | ❌ | planned, core first |
| Remote MCP | ❌ | planned; HTTP/SSE transports only when added |
| Bash | ❌ | intentionally absent: no shell on mobile, no fake tool |
| TUI | ❌ | replaced by the Obsidian chat view |

## Differences that matter

1. **Compaction is lossy and local.** It keeps the first user turn, the last 12 messages and a marker. The
   official implementation asks the model for a summary. Consequence: long sessions lose detail earlier, but
   never exceed the budget and never incur an extra request.
2. **No OAuth login.** Desktop Pi can open a loopback server for Anthropic/OpenAI OAuth; a WebView cannot.
   API keys (or a keyless local server) are required.
3. **Tool set is smaller.** No `bash`. Vault tools are path-scoped and permission-gated; the vault's
   `.obsidian` directory is invisible to the agent.
4. **Session files are compatible in shape, not in identity.** Header line + message lines; `pi` tooling can
   read them, but ids and metadata differ.

## Upgrade procedure for a new Pi release

1. Bump `@earendil-works/pi-ai` and `pi-agent-core` in `package.json`, run `npm install`.
2. `npm run typecheck` — report any breaking change in `AgentOptions`, provider factories or message types.
3. `npm test` — the loop test fails first if the event or tool contract changed.
4. Update this matrix and `docs/upstream-analysis.md` with the new commit/version.
