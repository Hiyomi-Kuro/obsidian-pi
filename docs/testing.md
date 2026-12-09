# Testing

## Automated

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest
npm run build       # typecheck + esbuild production bundle
```

Suite (`tests/`):

| File | What it proves |
| --- | --- |
| `agent-loop.test.ts` | **the core claim**: the official `Agent` loop, a real pi-ai openai-completions adapter, a real tool call, the result fed back, and a second request — all through official code with a fake SSE transport |
| `paths.test.ts` | traversal, absolute paths, protected prefixes, glob semantics |
| `sessions.test.ts` | create/append/load/list/rewrite/rename/fork/remove, corrupted-line tolerance, markdown export |
| `skills.test.ts` | frontmatter parsing, reference reads, traversal rejection, mobile flags, import |
| `tools.test.ts` | read offset/limit, write/edit, ambiguous edit refusal, protected paths, read-only mode, denial handling, grep/find, canvas and bases validation |

The provider test uses a fake `fetch`, so CI needs no API key and makes no network calls.

## Manual smoke test (required before a release)

1. Build, copy `main.js`, `manifest.json`, `styles.css` into `<vault>/.obsidian/plugins/obsidian-pi/`.
2. Enable the plugin, add a provider + model, press **Test**.
3. Ask: *"Find every note about <topic>, read the two most relevant, and write a summary note."*
4. Confirm each write in the modal; check the diff preview.
5. Verify the new note, then run **Undo last agent change**.
6. Close and reopen Obsidian; the session and its messages must return.
7. Repeat on Android. Check: keyboard does not cover the composer, streaming or buffered replies both render,
   Stop works mid-reply.

## Not covered

- Real Android/iOS device runs (no device in this environment). Everything mobile-related is marked
  "build-verified, not device-verified" in `docs/mobile-compatibility.md`.
- Real provider calls in CI (keys must never be committed).
- Load performance on a 10k-note vault.
