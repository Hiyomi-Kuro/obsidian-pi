# Security policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Open a private report through GitHub Security Advisories on
`https://github.com/Hiyomi-Kuro/obsidian-pi`, or email the maintainer listed in `manifest.json`.
Please include: version, platform, a description of the issue, and a minimal reproduction.

## Scope

In scope:

- Path traversal or access to `.obsidian/**` / `.git/**` through agent tools.
- Permission bypass (a write happening without approval in `confirm` mode).
- Secret leakage: API keys appearing in sessions, logs, backups or the chat transcript.
- Prompt injection that results in unauthorised vault changes.

Out of scope:

- The model provider's own handling of your data. Requests go directly to the endpoint you configure.
- `data.json` being synced with the vault when "Remember API keys" is enabled — this is documented behaviour.
- Malicious vault content that merely changes the agent's *answer*, unless it changes files without approval.

## Design assumptions

The agent never runs shell commands, never executes downloaded code, and never contacts a host you did not
configure as a provider. If you find a code path that violates one of these, treat it as a vulnerability.
