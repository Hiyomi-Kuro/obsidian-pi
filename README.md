# Obsidian Pi

Pi Agent, running inside your Obsidian vault — on your phone, without Termux, without a server.

Obsidian Pi embeds the official [`@earendil-works/pi-agent-core`](https://github.com/earendil-works/pi) agent
loop and `pi-ai` provider adapters, then gives the agent an Obsidian-shaped workspace: vault files, the live
editor, the metadata graph, frontmatter, canvases and Bases files.

Status: **v0.1.0 — MVP**. It reads, searches, edits and creates notes autonomously, with a permission gate and
undo. See [docs/roadmap.md](docs/roadmap.md) for what is *not* there yet.

## Why this is not a chat wrapper

- The agent loop, tool dispatch, streaming and provider protocol handling are official Pi code. The plugin does
  not reimplement them.
- The agent decides which tools to call, calls several in a row, reads the results and continues until the task
  is done.
- Tools are typed, path-scoped and permission-checked; note content cannot grant itself access.

## Install (manual / BRAT)

1. Download `main.js`, `manifest.json`, `styles.css` from a release.
2. Put them in `<vault>/.obsidian/plugins/obsidian-pi/`.
3. Enable **Obsidian Pi** in *Settings → Community plugins*.
4. Open *Settings → Obsidian Pi*, add a provider (preset + base URL + API key), add a model, press **Test**,
   then select it as the active model.
5. Run the command **Open chat** or tap the ✨ ribbon icon.

BRAT: add `Hiyomi-Kuro/obsidian-pi` as a beta repository.

## Providers

Any endpoint that speaks one of the official adapter dialects:

- OpenAI (`openai-responses`, `openai-completions`)
- Anthropic (`anthropic-messages`)
- Google Gemini (`google-generative-ai`)
- DeepSeek, OpenRouter, OpenCode Go, Ollama, LM Studio, and any OpenAI/Anthropic-compatible server

Each provider has its own base URL, key, headers, model list and transport. Model ids are free-form; "Fetch
list" queries `/models` when the server supports it.

## Permission modes

| Mode | Behaviour |
| --- | --- |
| Read only | searches and reads, never writes |
| Confirm changes (default) | every write/delete shows a diff and waits for **Allow** |
| Auto execute | writes inside the allowlist run without asking; deletions still ask |

`.obsidian/**` and `.git/**` are always off limits. `Undo last agent change` restores the previous content.

## What the agent can do

- **Vault**: read, write, edit, append, list, find, grep, mkdir, move, rename, copy, trash, file info.
- **Editor**: read the active note/selection/cursor, replace the selection, insert at the cursor, open notes.
- **Metadata**: backlinks, outlinks, unresolved links, tags, related notes, headings, blocks, outline.
- **Frontmatter**: read, merge, add/remove properties, query by property.
- **Canvas**: read, create, add/update/remove nodes, connect nodes, validate.
- **Bases**: read, create, edit, validate.
- **Skills**: `Pi/skills/*/SKILL.md`, loaded on demand.

## Context and sessions

- `AGENTS.md` is read from the vault root and from the active note's folder chain.
- Sessions are JSONL files under `Pi/sessions/`, resumable, with branch/fork support.
- Context compaction trims old turns when the budget is reached (heuristic, documented).
- Nothing is uploaded anywhere except the model provider you configured.

## Development

```bash
npm install
npm run dev        # watch build
npm run typecheck
npm test
npm run build      # production main.js
```

The test suite includes an end-to-end loop test that runs the official agent against a fake SSE provider and a
real tool call — no API key needed.

## Documentation

- [Architecture](docs/architecture.md)
- [Upstream analysis](docs/upstream-analysis.md)
- [Mobile compatibility](docs/mobile-compatibility.md)
- [Pi compatibility matrix](docs/pi-compatibility.md)
- [Tools](docs/tools.md) · [Skills](docs/skills.md) · [Security](docs/security.md)
- [Testing](docs/testing.md) · [Roadmap](docs/roadmap.md) · [Progress](docs/progress.md)

## License

MIT. Bundled Pi packages are MIT, © Mario Zechner and contributors — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
