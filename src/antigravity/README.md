# Antigravity Plugin (`src/antigravity/`)

Shared declarative plugin bundle for **Antigravity Desktop (2.0)**, **Antigravity CLI (`agy`)**, and **Antigravity IDE**. The automated tests exercise hook subprocesses and launchers, not every host's plugin discovery and hook delivery.

## Installation

Prepare the intact checkout and its dependencies using the [root guide](../../README.md#installation), with `CONTEXT_ROOT` set to its absolute path. Register the plugin with a symlink:

```sh
mkdir -p "$HOME/.gemini/config/plugins"
ln -s "$CONTEXT_ROOT/src/antigravity" "$HOME/.gemini/config/plugins/context"
```

Alternatively, declare its absolute path in `~/.gemini/config/plugins.json`:

```json
{ "entries": [{ "path": "/absolute/path/to/context/src/antigravity" }] }
```

Choose one registration method and inspect existing configuration rather than replacing it. The plugin needs the rest of the checkout; copying this directory alone is unsupported.

## How Antigravity Integrates This Plugin

Desktop, CLI and IDE discover the bundle through the plugin directory or `plugins.json`. Antigravity launches the MCP server and hooks as separate processes.

- **Route calls:** `call_mcp_tool` exposes the `context_context` server lazily. For Context calls, `PreToolUse` sets `Arguments._session_id` to the conversation ID. Chats in one workspace stay separate.
- **Share state:** Hooks and MCP use `$PLUGIN_DATA/sessions/<conversationId>.json`. The status displays read cached `selected_meta` without opening SQLite.
- **Detect drift:** `PreInvocation` checks watched revisions. A change produces a persistent notice, deduplicated by `last_drift_key`. It doesn't replace the loaded Brief.

Antigravity owns checklists, permission prompts, compaction and delegation.

## Plugin Bundle Anatomy

| Start here                                     | Responsibility                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `plugin.json`, `mcp_config.json`, `hooks.json` | Declarative plugin identity (`context`), MCP startup and lifecycle bindings                                              |
| `hooks/`                                       | Session binding, `_session_id` injection, watched-revision drift and reconciliation bookkeeping; see the lifecycle below |
| `bin/`                                         | Node.js 26+ discovery and physical-path MCP/statusline launchers; see packaging notes                                    |
| `statusline.ts`, `sidecars/context-status/`    | Cached session-status displays for CLI and Desktop                                                                       |
| `rules/AGENTS.md`, `skills/`                   | Always-on memory contract and on-demand workflows                                                                        |

Tool dispatch and session persistence live outside the bundle in [`src/mcp/`](../mcp/README.md); database and document contracts live in [`src/core/`](../core/README.md).

## Read-only usage analysis

The [usage skill](skills/context-usage-analyze/SKILL.md) resolves the [read-only CLI](../usage/README.md) from its physical directory. Authorize the registry and transcript roots separately. Only the exact bound `transcript_path` is read, never a sibling full transcript.

Skill discovery doesn't run analysis, grant access or add tracking. Current bindings aren't proof of past use.

## Brief/index ownership

Attach and refresh return [the Brief, index and direct grounding](../core/README.md#what-a-project-read-or-attachment-loads). Open [pinned topics](../core/README.md#how-to-author-and-read-back-documents) for details. The host can offload results. Brief size estimates don't measure billing or attention.

[Store migration, host activation and refresh](../core/README.md#compatibility-and-activation) are separate from installation.

## Hook Lifecycle & Request Flow

```mermaid
sequenceDiagram
  participant AGY as Antigravity Host
  participant Hooks as hooks/*.ts
  participant Store as plugin_data/sessions/<convId>.json
  participant MCP as mcp/server.ts
  participant DB as context.sqlite

  AGY->>Hooks: SessionStart {conversationId, transcriptPath, cwd}
  Hooks->>Store: save transcript_path + workspace pointer

  AGY->>Hooks: PreInvocation {conversationId}
  Hooks->>Store: load selected + watch[]
  Hooks->>DB: withExistingRead (check watched revisions)
  alt external revision changed
    Hooks->>Store: update last_drift_key
    Hooks-->>AGY: injectSteps: [systemMessage drift notice]
  end

  AGY->>Hooks: PreToolUse (call_mcp_tool | mcp_tool)
  alt Context MCP tool
    Hooks-->>AGY: decision: allow + overwrite Arguments._session_id = conversationId
  end
  AGY->>MCP: tools/call with _session_id
  MCP->>DB: read / write transaction
  MCP->>Store: update selected / watch / acknowledged

  AGY->>Hooks: PostToolUse (write_file | edit_file | run_command)
  Hooks->>Store: if !error && selected → acknowledged = false
```

## Status Indicators (CLI & Desktop 2.0)

### Antigravity CLI (`agy`) Statusline

Antigravity CLI supports a custom `statusLine` script in `~/.gemini/antigravity-cli/settings.json` (or via `/statusline <path>`). Use `"stack_with_default": true` to keep Antigravity's default status bar and display the attached Context project directly underneath it:

```json
{
  "statusLine": {
    "type": "command",
    "command": "~/.gemini/config/plugins/context/bin/statusline.sh",
    "enabled": true,
    "stack_with_default": true,
    "padding": 0
  }
}
```

- **When attached:** renders `● context · ▶ in progress · r4 · brief ~2.1k (0.2%) · <Project Title>` (plus `⚠ drift` if external changes were detected).
- **When detached:** outputs nothing so the default statusline stays uncluttered.
- **Zero-SQLite / fail-open:** reads only the per-conversation session JSON (automatically discovering `$PLUGIN_DATA/sessions` via `~/.local/state/context/antigravity-sessions-dir.txt`) and always exits `0`.

### Antigravity Desktop (2.0) Auxiliary Pane Sidecar

`sidecars/context-status/sidecar.json` declares a localhost-only Node HTTP sidecar (`ANTIGRAVITY_SIDECAR_WEB_PORT`, strict loopback `Host`/`Origin` validation) targeting `SIDECAR_UI_ENTRYPOINT_AUX_PANE`. By default `/` renders an overview of all active attached Context sessions (title, status, revision, brief size, drift alert, and bookkeeping state); if `?conversationId=<id>` (or `?cascadeId=<id>`) is supplied, it highlights that conversation and lists other attached conversations below. (Live Desktop 2.0 host activation and automatic conversation-ID injection are not yet verified against a live Desktop host.)

## Packaging & macOS GUI Notes

- **Intact checkout required:** Register `src/antigravity` in `~/.gemini/config/plugins.json` or symlink `~/.gemini/config/plugins/context` → `src/antigravity`. Do not copy `src/antigravity` without the parent repo (`start-mcp.sh` resolves its physical directory with `cd -P`/`pwd -P` to reach `../../mcp/server.ts`).
- **Node 26+ discovery:** `bin/run-node.sh` checks `CONTEXT_NODE_BIN`, `PATH`, `/opt/homebrew/bin/node`, `/usr/local/bin/node`, Volta, nvm, fnm, and mise to find a compatible runtime even under a minimal Finder/Dock environment. Set `CONTEXT_NODE_BIN` to an explicit Node 26+ binary when needed.
- **Storage and session configuration:** See the [core store settings](../core/README.md#storage-configuration) and [MCP session settings](../mcp/README.md#configuration). The plugin sets `CONTEXT_HOST=antigravity` and shares `PLUGIN_DATA` between its MCP server and hooks.
- **Fail-open hooks:** All hooks catch errors and return safe defaults (`{}` or `{"decision":"allow"}`) so they never block unrelated Antigravity operations.
