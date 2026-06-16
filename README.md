# cloud-handoff-guard

A Claude Code plugin that monitors the 5-hour usage window via `ccusage` and acts when you approach your token threshold — logging a warning, injecting context for Claude, or blocking non-essential tools and forcing a handoff.

## How it works

Two hooks run on every tool call:

- **PostToolUse — bridge-writer**: calls `ccusage blocks --json`, computes usage percentage, and writes a bridge file to `~/.claude/5h-usage-<session>.json`. A throttle (`refresh_seconds`) skips the `ccusage` call if the bridge file is already fresh.
- **PreToolUse — gate**: reads the bridge file and acts according to the configured mode. If the file is missing or older than `poll_cache_minutes`, no action is taken.

## Prerequisites

- Node.js ≥ 18
- `ccusage` CLI installed globally:

```bash
npm install -g ccusage
```

## Installation

### 1. Register the plugin in your Claude Code project

Add the plugin root to `.claude/settings.json` (or the equivalent config for your workspace):

```json
{
  "plugins": [
    "/path/to/cloud-handoff-guard"
  ]
}
```

Alternatively, set `CLAUDE_PLUGIN_ROOT` to point at the repository directory.

### 2. (Optional) Configure

Create `.planning/config.json` in your workspace root with a `handoff_guard` key:

```json
{
  "handoff_guard": {
    "mode": "prompt",
    "usage_threshold": 85
  }
}
```

Full configuration reference is below. All settings have safe defaults so the plugin works out of the box in `shadow` mode without any configuration.

## Modes

| Mode | Behavior when threshold is reached |
|------|-----------------------------------|
| `shadow` | Logs a warning to stderr. Tool is always allowed. Use this to observe behavior before committing to a stricter mode. |
| `prompt` | Injects structured context into Claude's PreToolUse envelope (`additionalContext`). Claude sees the usage warning and the suggested handoff command. Tool is still allowed. |
| `auto` | Blocks non-allowlisted tools (`permissionDecision: deny`) and surfaces the handoff message as the denial reason. Allowlisted commands always pass through. |

`shadow` is the default. Escalate to `prompt` or `auto` once you are confident in the threshold setting.

## Configuration

Configuration is loaded in this priority order (highest wins): **env vars > `.planning/config.json` > built-in defaults**.

### `.planning/config.json`

Place this file at the workspace root (next to `package.json` or `.git`):

```json
{
  "handoff_guard": {
    "disabled": false,
    "mode": "shadow",
    "usage_threshold": 90,
    "budget_tokens": null,
    "refresh_seconds": 30,
    "poll_cache_minutes": 2,
    "handoff_command": "/codex:handoff",
    "handoff_target": "Codex",
    "allowlist_extra": []
  }
}
```

### Config reference

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `disabled` | boolean | `false` | Set to `true` to disable all hooks instantly without removing the plugin. |
| `mode` | string | `"shadow"` | Operating mode: `shadow`, `prompt`, or `auto`. |
| `usage_threshold` | number | `90` | Percentage (1–100) at which the gate triggers. |
| `budget_tokens` | number\|null | `null` | Override the token limit used to compute usage percentage. When `null`, the limit is derived from the historical maximum of previous blocks reported by `ccusage`. |
| `refresh_seconds` | number | `30` | Minimum seconds between `ccusage` invocations. The bridge-writer skips the ccusage call if the bridge file is newer than this value. |
| `poll_cache_minutes` | number | `2` | Maximum age in minutes for a bridge file to be considered valid. The gate ignores files older than this and takes no action. |
| `handoff_command` | string | `"/codex:handoff"` | Slash command or shell command to run when handing off. Surfaced in the injected context and denial message. |
| `handoff_target` | string | `"Codex"` | Human-readable name of the handoff target agent. Used in messages. |
| `allowlist_extra` | string[] | `[]` | Additional Bash command prefixes to allow through in `auto` mode, beyond the built-in allowlist. |

### Environment variables

Env vars override file config for quick one-off changes or CI usage.

| Variable | Equivalent config key | Notes |
|----------|-----------------------|-------|
| `HANDOFF_GUARD_DISABLED=1` | `disabled: true` | Any value other than `1` is ignored. |
| `HANDOFF_GUARD_MODE` | `mode` | Must be `shadow`, `prompt`, or `auto`. |
| `HANDOFF_GUARD_THRESHOLD` | `usage_threshold` | Must be a number between 1 and 100. |
| `HANDOFF_GUARD_COMMAND` | `handoff_command` | Overrides the slash command injected into messages. |
| `HANDOFF_GUARD_TARGET` | `handoff_target` | Overrides the target agent name in messages. |
| `CLAUDE_SESSION_ID` | *(runtime only)* | Set automatically by the Claude Code runtime. Do not set this manually — the hooks read it from the hook payload instead. |

## Kill-switch

Set `HANDOFF_GUARD_DISABLED=1` in your environment or `"disabled": true` in config. Both hooks exit immediately without reading the bridge file or calling `ccusage`.

## Allowlist (auto mode)

In `auto` mode, tools are blocked when the threshold is reached — except for commands on the allowlist. This prevents the handoff mechanism itself from being blocked.

Built-in allowlist (Bash tool, first command token):

- `git` — version control operations
- `codex` — direct codex CLI calls
- `node` — node scripts, including those run by `/codex:handoff`

Add extra entries via `allowlist_extra`:

```json
{
  "handoff_guard": {
    "allowlist_extra": ["npx", "pnpm"]
  }
}
```

Only the `Bash` tool is filtered. All other Claude Code tools (Edit, Write, Read, etc.) are not affected by the allowlist and are blocked when the threshold is reached in `auto` mode.

## Bridge file

The bridge file is written to:

```
~/.claude/5h-usage-<session-id>.json
```

Example contents:

```json
{
  "session_id": "abc123",
  "timestamp": "2025-06-16T12:00:00.000Z",
  "pct": 91.4,
  "totalTokens": 182800,
  "maxTokens": 200000,
  "threshold": 90,
  "alert": true
}
```

## Troubleshooting

**No warnings appear despite high usage**

- Confirm `ccusage` is on your `PATH`: run `ccusage blocks --json` in a terminal and check the output.
- Check that the bridge file exists: `ls ~/.claude/5h-usage-*.json`
- Confirm the plugin is registered and `CLAUDE_PLUGIN_ROOT` resolves to the correct path.
- Check that `HANDOFF_GUARD_DISABLED` is not set to `1`.

**Gate never triggers even though the bridge file shows `alert: true`**

- The bridge file may be stale. `poll_cache_minutes` defaults to 2 — if the file is older, the gate ignores it. Try lowering `refresh_seconds` to force more frequent writes.

**`ccusage` reports zero or null usage**

- On cold start (the very first block), there are no historical blocks to derive a limit from. Set `budget_tokens` explicitly in config to provide a known limit.

**`auto` mode is blocking git / codex commands**

- Verify the Bash command starts with an allowlisted prefix (`git`, `codex`, `node`). Only the first token of the command is checked. Compound commands separated by `;`, `|`, or `&&` are not allowlisted even if they start with an allowed prefix.

## Using with Claude Code

This project includes hook definitions in `hooks/hooks.json` that Claude Code loads automatically when the plugin is registered.

```bash
claude    # Start Claude Code — reads plugin hooks automatically
```

## License

MIT — see [LICENSE](LICENSE)

## Author

[@ifelipesm](https://github.com/ifelipesm)
