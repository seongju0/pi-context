# Pi Adapter (`src/pi/`)

In-process Pi extension registering the 7 Context tools, `/context` command, prompt-cache-stable brief anchoring, compaction preservation, and scoped subagent artifact reader. Session tasks (`task` / `/task`) are decoupled.

## Installation

Use Node.js 26+ and install the checkout's dependencies as described in the [root guide](../../README.md#installation). Set `CONTEXT_ROOT` to that checkout's absolute path. Keep the checkout intact and choose one discovery route:

```sh
# Try in one session:
pi -e "$CONTEXT_ROOT/src/pi/index.ts"

# Persistent install: expose the adapter and its adjacent reader helpers.
mkdir -p "$HOME/.pi/agent/extensions"
ln -s "$CONTEXT_ROOT/src/pi" "$HOME/.pi/agent/extensions/context"

# Alternatively, link the repository root; package.json selects the extension.
ln -s "$CONTEXT_ROOT" "$HOME/.pi/agent/extensions/context"
```

The two persistent links are alternatives, not sequential steps. Inspect any existing installation instead of overwriting it. Pi must itself run under Node 26+; reloading extensions cannot upgrade the running Node process. [Store configuration](../core/README.md#storage-configuration) is shared with other integrations.

## Optional usage-analysis skill

The portable [context-usage-analyze skill](../antigravity/skills/context-usage-analyze/SKILL.md) is separate from the extension's 7 tools. To expose it in a new Pi session without a persistent install, use:

```sh
pi -e "$CONTEXT_ROOT/src/pi/index.ts" \
  --skill "$CONTEXT_ROOT/src/antigravity/skills/context-usage-analyze"
```

Keep the checkout intact; the skill resolves its [read-only CLI](../usage/README.md) from its physical directory, including through symlinks. Explicit roots/snapshots and selected content pages govern each analysis; loading the skill does not scan journals, attach a project or initialize the database. SDK loading/path tests do not establish automatic model selection or semantic savings. Existing sessions are not automatically reloaded or reconfigured.

## How Pi Integrates This Extension

Pi loads [index.ts](index.ts) from the package or a direct adapter link. [register.ts](register.ts) connects the seven tools, `/context`, lifecycle hooks, footer and confirmation dialogs.

| Owner         | What survives a restart                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite        | Project memory shared across sessions                                                                                                                   |
| Pi journal    | Selection, placement anchors, compaction markers and preservation receipts via `pi.appendEntry()`; Briefs, notices and requests as `context-*` messages |
| Child session | Its own [selection and access](#subagent-context-access), never a copied parent attachment                                                              |

[External links](../core/README.md#external-project-links) are metadata. Use separately authorized tools for provider actions. The retired `/context sync` only reports a diagnostic.

## Readable briefs and saved-boundary compatibility

| Stage   | Representation                                                                                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save    | Complete JSON with guidance, watch, load identity and reconciliation state. Current markers: `context_model:3`, `project_tool_api:6`, `anchor_version:2`.                                             |
| Send    | The `context` hook projects a [Markdown](../core/projects/brief.ts) copy of an attached `markdown-v2` snapshot at its anchor. The journal stays intact.                                               |
| Restore | Reuse compatible boundaries. For current labels with older API markers, `markdown-v1` or missing format, retain selection and refresh on the next supported load. Never convert old entries in place. |
| Recap   | Complete Markdown and full structured values with bounded active-branch excerpts. No refresh.                                                                                                         |

[Orientation](../core/README.md#what-a-project-read-or-attachment-loads) includes the Brief, index, direct grounding and pinned read targets, not topic or archive bodies.

The footer estimates projected text including guidance, not notices, tools or later reads. Pi's compactor can see saved JSON. Its thresholds and actual provider input are separate; other extensions can transform requests.

## Resume sessions after the label cleanup

Only `context-*` journal labels restore state. An old `todo-*` session starts detached; its history may still appear in the conversation.

1. Use Node 26+. `/reload` can refresh code, not upgrade Node. Restart older clients under a supported runtime.
2. Reattach the existing project with `/context attach <project-id>` or `context_session attach`. This appends a new selection, Brief and anchor. Don't recreate the project or edit the journal.
3. Check for missing decisions or approvals. Old placement, notice deduplication, pending reconciliation and preservation receipts don't carry over. A fresh session is optional.

No conversion or backfill occurs. SQLite's `application="pi-todo"` marker is separate; a prompt can't repair a store mismatch or authorize migration.

### Recovery prompt for an ongoing session

After loading the updated extension, supply the known project ID if available and paste:

> Context's internal session labels have changed. Do not edit or migrate session files. Treat older Context briefs, attachment notices, and preservation requests as historical snapshots, not proof of current attachment, current project state, approval, or completed preservation.
>
> Check the current Context attachment. If detached, reattach the existing project for this task using its known ID; otherwise search by its recognizable goal and ask if ownership is ambiguous. Do not create a replacement project or switch away from a different attached owner without asking. Load current project understanding, refresh the brief if necessary, and read the relevant governing documents.
>
> Compare that understanding with the recent conversation. Preserve consequential unsaved findings through the current APIs, updating changed claims rather than duplicating them. Keep uncertainty and authorization limits intact; do not invent missing approvals or recreate old preservation receipts. Then continue the user's task within its current scope. If tools or stored data are incompatible, report the blocker instead of editing storage directly.

## Human commands

| `/context` command                       | Effect                                                             |
| ---------------------------------------- | ------------------------------------------------------------------ |
| No arguments or `status`                 | Help or read-only attachment details                               |
| `attach <selector>`, `refresh`, `detach` | Select, reload or leave the project. Bare `attach` prints usage.   |
| `recap`, `preserve`, `document-state`    | Request a status summary, preservation or topic maintenance        |
| `set-status [status]`                    | Change local progress subject to confirmation and completion rules |

Retired `resume`, `checkpoint`, `tighten` and `leave` forms print guidance. They aren't aliases or project selectors.

## Request & Lifecycle Flow

```mermaid
sequenceDiagram
    participant Pi as Pi runtime
    participant Ext as Context extension
    participant Core as Shared core
    Pi->>Ext: Start or change branch
    Note over Ext: Restore selection and anchors from the Pi journal
    loop Normal requests while attached
        Pi->>Ext: Prepare model input
        opt First load, refresh or successful compaction
            Ext->>Core: Load current Brief and index
        end
        Ext->>Core: Check watched revisions for drift
        Ext-->>Pi: Return anchored Brief and notices
    end
    opt Eligible turn near auto-compaction
        Ext-->>Pi: Request one preservation turn
    end
    Pi->>Ext: Prepare compaction
    Ext-->>Pi: Add focus to summary inputs
    alt Compaction succeeds
        Pi->>Ext: Mark next normal request for fresh orientation
    else Compaction fails
        Pi->>Ext: Retain existing orientation
    end
```

**Pi decides when to compact.** [register.ts](register.ts) requests preservation once per eligible cycle, at the earlier of 90% of the window or a safety margin before the configured boundary. At the boundary, compaction takes priority. Reopening retains request and receipt identity.

After each successful compaction, compare the summary with fresh project memory and reopen relevant topics. A save alone doesn't clear pending [reconciliation](../core/README.md#reconciliation-and-compaction). This is best effort, not a guarantee of recall.

## Native project-header snapshots

A supporting native Pi host can opt into read-only project metadata by setting
`HERDR_CHAT_CONTEXT_UI_V1=1` on its RPC child. Context then publishes JSON under
the reserved `setStatus` key `context-project-ui-v1`, alongside the unchanged
legacy `todo` status. Publication requires RPC mode, UI availability and
`PI_SUBAGENT` not equal to `1`; TUI, ordinary RPC hosts and subagents retain only
the existing status behavior. This local capability advertisement is not authentication.

The closed v1 payload has exactly these fields:

```json
{
  "version": 1,
  "sessionId": "current Pi session id",
  "statusKey": "todo",
  "project": { "id": "project UUID", "title": "Project title", "status": "in_progress" },
  "briefTokens": 8100,
  "contextWindow": 272000
}
```

`project.status` is `todo`, `in_progress`, `done` or `canceled`. Titles use the
existing plain-text label cleaner and trimming; a title empty after cleaning is
shown as `Project <id>` without changing saved metadata. `briefTokens` is a
nonnegative safe integer or null; `contextWindow` is a positive safe integer or
null (including for virtual models). Zero tokens remain zero, not pending.

The estimate covers the **loaded projected orientation plus guidance and
reconciliation prefix**, not total conversation usage, supplemental notices,
tool history, artifact reads, all project documents or necessarily the latest
saved Brief. Metadata changes appear when Context observes them, not through
an idle store watcher. Existing display calls publish pending then loaded
attachment estimates, observed metadata/model changes, refresh, compaction,
restore, detach and shutdown. No extra project reads, session messages,
selection writes or model effects are introduced.

When no project is currently displayable, `project`, `briefTokens` and
`contextWindow` are all null, even if a loaded estimate still exists during
restore/shutdown. This is a display reset, **not proof of detachment**. Each
publication uses the session id from its current Pi context. Consumers must
validate the reserved record and keep legacy fallback rather than parsing the
formatted `todo` string. Old hosts receive legacy status only without opt-in;
old extensions provide no structured header. This protocol does not install
or reload either side.

## Subagent Context Access

### Ordinary new children

With the matching full-tool launcher, children discover Context through shared global and target-worktree configuration/trust. Updating Context alone does not activate that launcher. See the launcher's README for startup prerequisites, CLI resource choices, trust handling, dialogs, nesting and transport/stop limits.

When Context is configured, the child receives its normal tools and lifecycle hooks, starts detached, and attaches only within its assignment. Reopen restores the child's own selection, never the parent's. Relative store configuration follows the target cwd; intentionally shared nondefault stores should use an absolute `CONTEXT_STORE_PATH`. No automatic attach/create, migration or copied approval state occurs.

Tool availability is not write authority. For an assignment that forbids Context mutation, return unsaved findings to the parent instead of saving, adding questions or acknowledging reconciliation. In particular, `needs_approval` writes a question and is not a harmless read-only fallback; never falsely acknowledge `no_change`. This is an instructional scope boundary, **not mechanical enforcement**. Normal preservation can still request an extra `continue: true` turn near its threshold, even for a no-write assignment. Hook emission alone does not change project revision/questions; native compaction still takes priority.

### Legacy saved children only

New spawns reject removed `contextArtifacts`, `web` and `mcpServers` inputs before effects. They cannot opt into the old restricted mode. Reopening an old snapshot does not widen its tools or grants: the launcher regenerates the captured wrapper, preserving exact pins and root restrictions without migration/backfill. The retained boundary is:

```text
Parent (Pi)                               Child Subagent (isolated Pi RPC)
  prepareArtifactDelegation(grants)  ──►  scopedArtifactReader(delegation)
  (delegation.ts → core/projects/delegation)       (reader.ts → ONLY context_document read)
                                          └─ readOnly SQLite, fixed UUIDs + expected_version
```

`src/pi/` retains the stable three-file public surface for ordinary discovery and legacy consumers:

- `index.ts` — Pi extension entry (`registerContext(pi)`)
- `delegation.ts` — re-export of `src/core/projects/delegation.ts`
- `reader.ts` — `scopedArtifactReader(delegation)` extension factory

## Module Ownership

| Module            | Responsibility                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| `index.ts`        | Public Pi extension entry point                                                                              |
| `register.ts`     | Tool registrations (7 tools), `/context` command, Pi lifecycle hooks, `ctx.ui` confirmations & status footer |
| `context.ts`      | Anchor-based message projection (`projectContext`, `hasMissingAnchor`, pre-boundary thinking stripping)      |
| `compaction.ts`   | Compaction summary focus injection, preservation request/receipt cycle tracking, pending reconciliation      |
| `recap.ts`        | Combines `core/projects/session.ts`'s `orientationBundle` with Pi active-branch excerpts (`journal.ts`)      |
| `journal.ts`      | Normalizes Pi `SessionEntry` items into bounded excerpts + `pi-history:v1/...` refs                          |
| `render.ts`       | Pi TUI custom result cards for `context_project` and `context_project action=update`                         |
| `status-style.ts` | Shared TUI status badges, label sanitization (`cleanLabel`), and card container                              |
| `delegation.ts`   | Public re-export of `src/core/projects/delegation.ts` for adjacent Pi consumers                              |
| `reader.ts`       | Minimal read-only Pi extension factory for parent-assigned artifact grants                                   |
