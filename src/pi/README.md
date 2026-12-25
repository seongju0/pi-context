# Pi Adapter (`src/pi/`)

The Pi extension registers seven tools and `/context`. It keeps the Brief stable between requests and reloads it after compaction.

## Installation

[Prepare the checkout](../core/README.md#prepare-the-checkout), then choose one discovery route:

```sh
# Try in one session:
pi -e "$CONTEXT_ROOT/src/pi/index.ts"

# Persistent install: expose the adapter and its adjacent reader helpers.
mkdir -p "$HOME/.pi/agent/extensions"
ln -s "$CONTEXT_ROOT/src/pi" "$HOME/.pi/agent/extensions/pi-context"

# Alternatively, link the repository root; package.json selects the extension.
ln -s "$CONTEXT_ROOT" "$HOME/.pi/agent/extensions/pi-context"
```

The two persistent links are alternatives, not sequential steps. Inspect any existing installation instead of overwriting it. Pi must itself run under Node 26+; reloading extensions cannot upgrade the running Node process. [Store configuration](../core/README.md#storage-configuration) keeps its existing paths and identities.

## Optional usage-analysis skill

The portable [context-usage-analyze skill](../../skills/context-usage-analyze/SKILL.md) is separate from the extension's 7 tools. To expose it in a new Pi session without a persistent install, use:

```sh
pi -e "$CONTEXT_ROOT/src/pi/index.ts" \
  --skill "$CONTEXT_ROOT/skills/context-usage-analyze"
```

Keep the checkout intact; the skill resolves its [read-only CLI](../usage/README.md) from its physical directory, including through symlinks. Explicit roots/snapshots and selected content pages govern each analysis; loading the skill does not scan journals, attach a project or initialize the database. SDK loading/path tests do not establish automatic model selection or semantic savings. Existing sessions are not automatically reloaded or reconfigured.

## How Pi Integrates This Extension

Pi loads [index.ts](index.ts) from the package or a direct adapter link. [register.ts](register.ts) connects the seven tools, `/context`, lifecycle hooks, footer and confirmation dialogs.

| Owner          | What survives a restart                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite         | Project memory shared across sessions                                                                                                                   |
| Pi journal     | Selection, placement anchors, compaction markers and preservation receipts via `pi.appendEntry()`; Briefs, notices and requests as `context-*` messages |
| Other sessions | Share saved project memory through the [same store](#working-across-sessions), not attachments or permissions                                           |

[External links](../core/README.md#external-project-links) are metadata. Use separately authorized tools for provider actions. The retired `/context sync` only reports a diagnostic.

## Readable briefs and saved-boundary compatibility

| Stage   | Representation                                                                                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save    | Complete JSON with guidance, watch, load identity and reconciliation state. Current markers: `context_model:3`, `project_tool_api:6`, `anchor_version:2`.                                             |
| Send    | The `context` hook projects a compact Markdown copy of an attached `markdown-v2` snapshot at its anchor. The journal stays intact.                                                                    |
| Restore | Reuse compatible boundaries. For current labels with older API markers, `markdown-v1` or missing format, retain selection and refresh on the next supported load. Never convert old entries in place. |
| Recap   | Complete Markdown and full structured values with bounded active-branch excerpts. No refresh.                                                                                                         |

[Orientation](../core/README.md#what-a-project-read-or-attachment-loads) includes the Brief, index, direct grounding and pinned read targets, not topic or archive bodies.

In the projected copy, a legend can replace repeated document fields and read objects. Apply `document_defaults`, then take `document_read.input_defaults` and map each argument in `input_fields` from the descriptor. For example, `id` comes from `source_owner_id` and `expected_version` comes from `version`. This works for owner and foreign topics, Briefs and archives. If the projection uses inline `read` objects instead, pass them directly. Saved JSON, recap and other tool results keep their existing formats.

The footer estimates projected text including guidance, not notices, tools or later reads. Pi's compactor can see saved JSON. Its thresholds and actual provider input are separate; other extensions can transform requests.

### Review and distill project memory

At **48,000 JavaScript string characters or more**, the projected orientation includes a cue to review it once when relevant. Nothing is cut or saved, and the cue does not start another turn. You can also request a review below the threshold.

1. Call `context_document` with `action: "inspect"` (no other fields). It measures the current attachment and returns the Brief pin, up to 12 optional owner topics ranked by index size, and protected counts. Open the relevant pinned documents before proposing changes; size or age alone is not a reason to cut.
2. Call `context_document` with `action: "preview"`, `id` (the inspected `project`), `revision`, and 1–12 `changes`. Each change needs `artifact_id` and `expected_version`: `replace_brief` takes `body`, `shorten_description` takes `description`, and `on_demand` accepts only an optional indexed owner topic. Propose at most one change per document. Archives and foreign topics are not cleanup targets.
3. Show exact changes, rationale, scope, uncertainty and estimated savings. Ask for explicit approval of the specific cleanup before using existing `save` or `set_context_state`, and only within your assignment. Hiding removes a topic from active orientation and active search, including in referencing projects. Keep its full artifact ID discoverable in the Brief; a recorded version can go stale. Full project reads and full search can still find retained sources. Use current pins and verify receipts and readback. Stop on drift or a partial save.

Inspect and preview read the live attached project without refreshing the loaded boundary, acknowledging reconciliation or applying changes. Estimates count only this orientation, including its review cue, not session guidance, tokens or effects on referencing projects. They hold revision/version, dates and other metadata fixed, and can show negative savings. Preview does not judge the draft or grant approval; arguments can still appear in session history.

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
| `recap`, `preserve`                      | Request a status summary or preservation                           |
| `document-state`                         | Request a topic-maintenance proposal, not approval to apply it     |
| `set-status [status]`                    | Change local progress subject to confirmation and completion rules |

`/context document-state` asks the agent to inspect current pinned evidence, preview supported changes and explain exactly what would change. It does not approve cleanup. The agent must ask for explicit approval of the specific changes before writing.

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
    Ext-->>Pi: Guide the history summary only
    alt Compaction succeeds
        Pi->>Ext: Mark next normal request for fresh orientation
    else Compaction fails
        Pi->>Ext: Retain existing orientation
    end
```

**Pi decides when to compact.** [lifecycle.ts](lifecycle.ts) requests preservation once per eligible cycle, at the earlier of 90% of the window or a safety margin before the configured boundary. At the boundary, compaction takes priority. Reopening retains request and receipt identity.

Pi summarizes a split turn separately. [Context](compaction.ts) leaves that input untouched so its reminder can't replace the user's request. After compaction, reconcile and resume unfinished work within the user's current authorization. A save alone doesn't clear pending [reconciliation](../core/README.md#reconciliation-and-compaction). This is best effort, not a guarantee of recall.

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

## Working across sessions

Give another session the project ID, task and permissions. Include any unsaved decisions or specific sources it needs. It can attach the same project with `context_session` and read the Brief and topics directly. Each session restores its own selection. Across worktrees, use an absolute `CONTEXT_STORE_PATH` if you override the default.

If the assignment is read-only, report findings without saving, adding questions or acknowledging reconciliation. A preservation reminder doesn't change that scope. In particular, `needs_approval` writes a question.

An ordinary attachment does **not** enforce read-only access. The separate legacy [scoped reader](reader.ts) permits only assigned document reads at fixed owner, document and version pins. It never substitutes a full attachment when a grant fails.

## Module Ownership

| Module            | Responsibility                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `index.ts`        | Public Pi extension entry point                                                                         |
| `register.ts`     | Connect the extension to one session and store                                                          |
| `lifecycle.ts`    | Own session state, event handlers, preservation, and the status footer                                  |
| `tools.ts`        | Seven tool registrations, input validation, confirmation prompts and response formats                   |
| `command.ts`      | Interactive /context commands over the same session                                                     |
| `boundary.ts`     | Validate saved orientations and render the model-facing Brief without rewriting journal entries         |
| `context.ts`      | Anchor-based message projection (`projectContext`, `hasMissingAnchor`, pre-boundary thinking stripping) |
| `compaction.ts`   | Compaction summary focus injection, preservation request/receipt cycle tracking, pending reconciliation |
| `recap.ts`        | Combines `core/projects/session.ts`'s `orientationBundle` with Pi active-branch excerpts (`journal.ts`) |
| `journal.ts`      | Normalizes Pi `SessionEntry` items into bounded excerpts + `pi-history:v1/...` refs                     |
| `render.ts`       | Pi TUI custom result cards for `context_project` and `context_project action=update`                    |
| `status-style.ts` | Shared TUI status badges, label sanitization (`cleanLabel`), and card container                         |
| `delegation.ts`   | Public re-export of `src/core/projects/delegation.ts` for adjacent Pi consumers                         |
| `reader.ts`       | Minimal read-only Pi extension factory for parent-assigned artifact grants                              |
