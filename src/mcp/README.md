# Stdio MCP Adapter (`src/mcp/`)

Host-agnostic Model Context Protocol server (`@modelcontextprotocol/sdk`) exposing the 7 host-independent Context tools over stdio. Used by the Antigravity plugin and any generic MCP client.

## Configuration

[Prepare the checkout](../core/README.md#prepare-the-checkout), then configure your MCP client to run `node /absolute/path/to/context/src/mcp/server.ts` over stdio using Node.js 26+. The client owns process startup and reconnection; the server is not an HTTP endpoint.

| Variable              | Default                                                                             | Purpose                                                                        |
| --------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `CONTEXT_SESSION_DIR` | `$PLUGIN_DATA/sessions` when available, otherwise `~/.local/state/context/sessions` | Per-conversation MCP/hook bookkeeping; separate from the project database      |
| `CONTEXT_SESSION_ID`  | Process-local `mcp-<uuid>` for a generic client                                     | Explicit conversation identity; use distinct IDs for independent conversations |
| `CONTEXT_HOST`        | `mcp`; `antigravity` in the plugin                                                  | Host guidance and eligibility for Antigravity workspace-pointer fallback       |

[Store configuration](../core/README.md#storage-configuration) applies to every host. Sharing the database does not mean sharing conversation identity; see the isolation rules below.

## Request Pipeline

```mermaid
flowchart TD
    Call["tools/call"] --> Check{"Known tool and valid arguments?"}
    Check -->|No| Error["Return error"]
    Check -->|Yes| Route["Extract and strip _session_id"]
    Route --> Dispatch["Dispatch with the resolved session"]
    Dispatch -->|Session operations| State["Session state"]
    Dispatch -->|Project and library operations| Core["Shared core"]
```

- **Approval:** MCP has no Pi confirmation dialog. Knowledge, link and outcome changes require explicit current-conversation `approval_evidence`.
- **External links:** [Store relationship metadata](../core/README.md#external-project-links) with `context_project update`. No Linear tool or provider sync.
- **Upgrades:** [Migrate older stores separately](../core/README.md#explicit-all-project-cutover). Reconnect or reload the tool catalog, then call `context_session refresh`.
- **Compaction:** Generic MCP has no native compaction event stream. Don't assume automatic reinjection; [restore orientation explicitly](../core/README.md#reconciliation-and-compaction).

## Response Policy

| Result                    | Text                                                                                                           | Structured content                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Attach, refresh, recap    | Complete [Markdown orientation](../core/README.md#what-a-project-read-or-attachment-loads) with pinned targets | Full canonical JSON                  |
| Document and record reads | Bounded page                                                                                                   | Same page                            |
| Successful writes         | Complete compact JSON receipt                                                                                  | Same receipt, no record/catalog echo |
| Ordinary JSON             | Up to 45,000 characters with a truncation notice                                                               | Full result                          |

[Recap](recap.ts) reads the **whole** supplied transcript file. Only the returned excerpts are bounded: up to 12 entries, 1,000 characters each, excluding thinking, system messages and images. Recap doesn't refresh, observe or acknowledge.

Clients can limit or offload output. Complete server text doesn't prove the model saw it.

### Loaded-brief estimate

Attach and refresh estimate the Markdown body as `max(1, ceil(chars / 4))` in `selected_meta.brief_tokens`. Observation and recap retain that estimate. Installation doesn't migrate it.

This excludes guidance, the envelope, recap evidence and later turns. It's neither Pi's SDK estimate nor a bill.

### Project reads and writes

See [core read and write rules](../core/README.md#read-load-and-edit) for SQL descriptors, pins and receipts. [Checkpoint ordering](../core/README.md#checkpoint-ordering-and-consent) distinguishes exact retries from new writes.

## Session Isolation Matrix

| Host (`CONTEXT_HOST`) | `_session_id` present       | `CONTEXT_SESSION_ID` set | Fallback                                | Shares workspace pointer? |
| --------------------- | --------------------------- | ------------------------ | --------------------------------------- | ------------------------- |
| `antigravity`         | Uses exact `conversationId` | Uses env var             | `_active_<cwdHash>.json` → process UUID | Yes (fallback only)       |
| `mcp` (default)       | Uses exact `_session_id`    | Uses env var             | Process-local `mcp-<uuid>`              | **Never**                 |

> **Concurrency note:** `session-store.ts` writes JSON atomically (temp file + `rename`, mode `0o600`), so files are never torn. Concurrent read-modify-writes from hooks and MCP on the exact same conversation are lockless (last-writer-wins); project data itself is protected by SQLite WAL transactions.

## Module Ownership

| Module             | Responsibility                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server.ts`        | `@modelcontextprotocol/sdk` stdio server (`createContextMcpServer`), augmented schema validation, tool dispatch                                                |
| `session-store.ts` | Per-conversation JSON state (`selected`, `acknowledged`, `watch`, `last_drift_key`, `transcript_path`) shared with hooks                                       |
| `recap.ts`         | `mcpRecap()`; reads the whole transcript file, then bounds returned excerpts (Antigravity steps + generic JSONL fallback; excludes thinking & system messages) |
