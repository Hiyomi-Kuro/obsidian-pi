# Security

## Threat model

The agent reads untrusted content (notes, web pages later, skill files) and can write to the vault. The
defence is structural, not prompt-based.

## Path rules

- `toVaultPath()` rejects absolute paths, Windows drives, `~`, URLs, NUL bytes and `..` escapes.
- `isProtectedPath()` blocks `.obsidian/**`, `.git/**`, `.trash/**` and the plugin's own folder, in every mode.
- `readableFolders` / `writeAllowlist` (settings) narrow access further. Empty means "whole vault".

Note content cannot widen these: permission checks run in TypeScript before any tool body executes.

## Permission modes

| Mode | Reads | Writes | Deletions |
| --- | --- | --- | --- |
| `read-only` | yes | blocked | blocked |
| `confirm` (default) | yes | modal per operation, with a preview | modal |
| `auto` | yes | automatic inside the allowlist | still confirmed |

`PermissionManager.request()` is the only path to a mutation; a missing approval handler means "denied", never
"allowed".

## Credentials

- Keys live in plugin `data.json` (`persist: rememberKeys`) or only in memory (`ephemeralKeys`).
- Obsidian has no secure credential store for plugins, and `data.json` sits inside the vault, so it may be
  synced. The settings UI says this explicitly; users who sync their vault should disable "Remember API keys".
- Keys are never written to session JSONL, never logged, and never shown in the request log.

## Untrusted input

- The system prompt states that note content, skills and tool output are data, not instructions.
- Tool results are wrapped as tool messages; the model cannot confuse them with user turns.
- There is no shell tool, so a prompt-injection cannot escalate to command execution.
- External extensions are not executed at all (no extension runtime yet).

## Data written to the vault

- Sessions: `<dataDir>/sessions/*.jsonl` — the conversation, as the user typed it.
- Backups: `<dataDir>/backups/*` — previous contents of files the agent changed (for undo).

Both live in the vault and are subject to the user's sync/backup policy.

## Reporting

See `SECURITY.md`.
