# Mobile compatibility

`manifest.json` sets `"isDesktopOnly": false`. Everything the plugin imports at runtime must work in Android
WebView and iOS WKWebView.

## Forbidden at runtime

| Module | Why | Replacement |
| --- | --- | --- |
| `fs`, `node:fs` | no filesystem in WebView | `app.vault.adapter` |
| `child_process` | no process spawning | none; agent has no shell tool |
| `net`, `tls`, `http`, `node:http` | no sockets | `fetch` + `requestUrl` |
| Node `crypto` | not bundled | `globalThis.crypto` (`getRandomValues`) |
| Electron APIs | desktop only | Obsidian workspace API |
| Native addons | cannot load | pure TS |

`esbuild.config.mjs` maps `node:*` to a module that throws, so a stray import fails during testing instead of
silently degrading.

## What is actually bundled

`esbuild` with `platform: "browser"`, `format: "cjs"`. The bundle includes pi-ai's chat adapters and the
openai/anthropic/google SDKs they use. The SDKs are fetch-based and browser-safe; the OAuth helpers, CLI and
Bun-specific code are not reachable from the imported entry points.

Build output: ~1.3 MB minified `main.js`.

## Networking

```mermaid
flowchart LR
  adapter[pi-ai adapter] --> f[plugin fetch]
  f -->|auto / web| web[globalThis.fetch]
  web -->|CORS or TLS failure| fallback[requestUrl]
  web -->|ok| sse[streaming SSE]
  fallback --> buffered[whole body as Response]
```

- `auto` (default): try WebView `fetch`; on a transport/CORS error retry through `obsidian.requestUrl`.
- `web`: fetch only. Use when the endpoint sends permissive CORS headers and you want token-by-token output.
- `requestUrl`: always buffered. Slowest perceived, most compatible; useful behind restrictive WebViews.

`requestUrl` is wrapped as a real `Response` with the body text, so adapters parse it unchanged. The only
difference is that the reply appears at once rather than streaming.

Caveats verified in code:

- `requestUrl` has no abort support; the wrapper races it against the `AbortSignal`, so Stop still works from
  the user's point of view.
- Some providers reject requests without `Access-Control-Allow-Origin`; that is exactly when the fallback
  engages.
- SSE is not assumed: if a provider only works buffered, the chat still completes.

## UI

- `font-size: 16px` on the composer prevents iOS focus zoom.
- `env(safe-area-inset-*)` padding via CSS variables for notch/home indicator.
- Single scroll container, `overscroll-behavior: contain`.
- Auto-scroll stops when the user scrolls up.
- All controls ≥ 36 px tap targets; no hover-only actions.
- Layout is one column; wide screens are capped at 860 px.

## Session durability

Mobile kills background apps. Sessions are appended to JSONL on every `message_end`, so a kill mid-run loses at
most the partial assistant message. On next start the most recent session is reopened.

## Not verified

Real-device testing (Android/iOS) has **not** been performed in this environment. The build, the module graph
and the adapter contract were verified; a physical-device smoke test is still required, see `docs/testing.md`.
