# Core domain (`src/core/`)

Node.js 26+ (`node:sqlite`) owns project memory, reusable knowledge and relationships without host SDK/UI dependencies. Pi and MCP share these operations; Antigravity uses MCP.

## Prepare the checkout

From the repository root with Node.js 26+, run `npm ci` and set `export CONTEXT_ROOT="$PWD"`. Keep the checkout intact: both adapters import the shared core. For an existing store, check [compatibility](#compatibility-and-activation) before opening it.

## Storage configuration

Default: `~/.local/share/context/context.sqlite`. `CONTEXT_STORE_PATH` accepts a directory or explicit `.sqlite` / `.db` path. Ordinary `withRead` can initialize a missing store. `withExistingRead` requires an existing supported store and initializes no domain data; SQLite may manage WAL/SHM sidecars. Never use the default store for synthetic checks.

## One information owner

```text
Project metadata       identity / goal / status / questions / prerequisites / external links
Intrinsic Brief        concise current understanding and uncertainty, with pointers
Topic documents        detailed rules / rationale / alternatives / scoped approval provenance
Source archive         exact pre-cutover owner JSON, historical and immutable
Native history / QA    execution receipts
```

Project5 replaces the old `current_state`, evidence, decisions, references, next_actions and artifacts fields. There's no decision register or approval query.

- **Outcome changes** need user evidence or native Pi confirmation. Only the current outcome gets an optional `outcome_approval`; unrelated writes preserve it.
- **Agreement in prose** explains a decision. It doesn't authorize execution. Knowledge and links have separate consent gates.

## Compatibility and activation

These version numbers describe different contracts, not successive names for one format:

| Boundary           | Current contract                                                                 | Compatibility / adoption                                                                                                                                                                                                                |
| ------------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Executable tools   | API6: the [seven advertised tools](../../README.md#tools-available-to-the-agent) | Old names/actions are not aliases; hard-coded callers must update. The catalog cutover preserves IDs, opaque version tokens, history, fixed worker grants and current `context-*` journal labels; it does not itself migrate the store. |
| Persistent store   | SQLite schema4 / Project5 (`user_version=4`, store `context_model=5`)            | Ordinary reads never migrate older stores. Schema2/Project3 needs the explicit schema2→3 external-links conversion, then schema3→4 project-memory conversion; intermediate schema3 is not a current-runtime fallback.                   |
| Loaded orientation | `context_model:3`                                                                | Brief/index/one-hop grounding envelope described [below](#read-load-and-edit); distinct from the store's `context_model` marker.                                                                                                        |

Editing or installing this checkout does not activate a host or prove live adoption. Coordinate migration, client reload/reconnect and fresh orientation separately. Pi refreshes older marked boundaries to API6 through its normal restore/request path; callers that used top-level `todo` or `documents` from writes must switch to flat receipt fields or explicit reads. There is no legacy write response mode. MCP clients must reload their tool catalog and call `context_session refresh`. See [explicit all-project cutover](#explicit-all-project-cutover) for operational gates and [Pi session recovery](../pi/README.md#resume-sessions-after-the-label-cleanup) for retired journal labels.

## SQLite schema4 / Project5 invariants

Exact DDL, WAL, `user_version=4`, `context_model=5` and `application="pi-todo"` are validated. The application identity is intentionally unchanged.

| Table                                       | Ownership                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `owners`                                    | Canonical Project5 metadata JSON, keyed by UUID                                             |
| `project_documents`                         | Owner/document identity, stable ordinal, role, format, metadata and current version pointer |
| `project_document_revisions`                | Immutable `(owner_id,document_id,version)` body BLOBs and UTF16 character counts            |
| `retained_legacy_files`                     | Exact retained source/history bytes, not runtime fallback                                   |
| `knowledge_entries` / `knowledge_revisions` | Independently versioned reusable knowledge                                                  |
| `context_links` / `context_link_revisions`  | Associations and their history                                                              |
| `context_operations`                        | Knowledge/link session-key digest receipts                                                  |
| `store_metadata`                            | Schema/application/provenance markers                                                       |

Document ordinals are nonnegative and unique per owner. Brief is ordinal 0 and exactly one per project; SQL enforces at most one and domain validation enforces existence. Composite current-pointer/revision foreign keys include owner AND document identity. Metadata and body/pointer/ref/owner revision changes commit or roll back together. `Located.documents` is SQL-derived metadata, never a stored JSON catalog.

## Read, load and edit

### What a project read or attachment loads

- **Read views and validation:** `projects/session.ts` owns `projectReadView` for active/full project reads. `context_project read` defaults to full; regenerated discovery/link targets explicitly use active. Shared per-action validators in `projects/inputs.ts` reject irrelevant project/document fields in both adapters before reads/UI; consent and exact accepted replay remain with domain owners.
- **Orientation:** `context_model:3` contains `{selected,project:{directory,context,dependency},brief,document_index,grounding,prerequisites,links,watch}`. Exactly one selected Brief descriptor/body is inline, not duplicated in `project.context`. The index includes only explicitly enrolled, non-hidden current topics plus the selected owner's immutable archive descriptor when present. Removing a ref removes topic enrollment. The own intrinsic Brief is not repeated in the index; archive is a labelled historical exception, not a current governing topic.
- **Direct sources:** Project-grounding loads only that source's compact metadata and Brief in one hop, not its topics/archive/neighbors. Topic counts use stored revision metadata, not body reads.
- **Rendering and recap:** `projects/brief.ts` renders complete deterministic Markdown with safe literal blocks and residual metadata; it does not summarize, infer approval or choose different sources. Recap combines saved orientation with bounded host-owned session evidence, not live verification or automatic progress prose.

### How to page source documents

Descriptors are source-qualified: `{source_owner_id,artifact_id,role,kind,format,title,description,lifecycle,required,version,chars,applies_to,read_only,read}`. Versions are opaque; `.md` tokens do not imply physical files or content type. Character pages stay at most 12000 characters, with pinned continuations; line reads require current `expected_version` on every page and return hash anchors.

A document descriptor's `read` object works as-is in the full Pi and MCP `context_document` tools. Only reads accept the optional `tool: "context_document"` label. Other tools and legacy scoped readers retain their own input contracts.

- **Characters:** pass `descriptor.read`, then add `offset: page.next_offset` and `expected_version: page.version` until `next_offset` is null.
- **Lines:** add `start_line` and `end_line` to the pinned target. Don't send `offset` or `limit` with them.

### How to author and read back documents

- **Create a topic:** Require title/kind/description/lifecycle/required/body; new kind is research/design and `applies_to` is empty if supplied. The 200-topic bound excludes intrinsic roles.
- **Update an existing document:** Require current owner revision AND `expected_version`, including metadata-only/full-body updates. Omitted metadata stays unchanged. Omit kind for Brief or to preserve an imported historical kind.
- **Edit bodies:** `body`/`body_edits` are exclusive. Anchored edits use original nonoverlapping ranges; Brief/topic authoring stays capped at 100000 characters. Brief cannot be hidden, retired or weakened from current/required.
- **Read an archive:** Archive is migration-only, JSON and immutable. Its exact source body may exceed 100000 characters: a preservation exception, NOT larger editable bounds or a generic archive authoring API.
- **Use receipts:** Both tool surfaces return only `{saved:true,revision,version,status?}`, plus `artifact_id` on creation. Existing edits keep their submitted document ID. Read the project for its catalog. Internally `saveArtifact` returns the affected ID directly, never inferred by list order.
- **Handle uncertainty:** After uncertain writes inspect current catalog/body before retrying. No automatic rebase, multi-document atomicity or guaranteed undo.

### Chaining confirmed document saves

For two already-read fictional documents A and B under one owner, carry the returned **owner revision** forward while keeping each document's **own opaque pin**. This is caller pseudocode, not a batching API:

```text
catalog = context_project(read, selector=owner)
R = catalog.todo.revision
A, B = select the matching document descriptors from catalog.documents
pinA, pinB = A.version, B.version
read A and B at pinA/pinB, covering the rule and relevant qualifiers
read consequential source lines at those pins to obtain A's and B's hash anchors
receiptA = compact JSON from context_document(
  save, id=owner, revision=R, artifact_id=A.artifact_id, expected_version=pinA,
  body_edits=A's anchored changes)
require receiptA.saved; R1 = receiptA.revision
receiptB = compact JSON from context_document(
  save, id=owner, revision=R1, artifact_id=B.artifact_id, expected_version=pinB,
  body_edits=B's own anchored changes)
require receiptB.saved
read back consequential changed excerpts of A/B at their returned/current pins
```

Use the receipt fields directly in Pi and MCP structured results. To check A, read with `id: owner`, `artifact_id: A.artifact_id` and `expected_version: receiptA.version`. Never infer revisions from filenames or use A's pin for B.

| Situation                            | Next step                                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| A confirmed, B's pin known, no drift | Carry A's owner revision forward. Keep B's own pin.                                                                         |
| B rejects after A succeeds           | A stays saved. Inspect current sources; don't replay A.                                                                     |
| Drift or uncertain result            | Check the catalog and affected bodies before retrying.                                                                      |
| Both confirmed                       | Read back the changed excerpts, including scope, exceptions and approval limits. A receipt proves persistence, not meaning. |

### Questions, search and topic visibility

- Question-only `context_project action=read_question` retains bounded revision-pinned reads.
  Use `context_project search` to locate a project by title or outcome. Use `context_search` for literal content matches:

| Scope               | Default results                                               | Example question                              |
| ------------------- | ------------------------------------------------------------- | --------------------------------------------- |
| `project` (default) | `passages`: separate matching fields, questions and documents | Where did we discuss embargoes?               |
| `knowledge`         | `entities`: one best hit per library entry                    | Which reusable policies mention embargoes?    |
| `all`               | `entities`: one best hit per project or entry                 | Which projects or policies mention embargoes? |

`results: "entities"` alone searches both; add `scope: "project"` for projects only. Passages require project scope and don't enumerate every occurrence in a document. Omit `selector` for store-wide search, even while attached. A selector limits search to a project, its direct sources and linked knowledge as applicable. No recursive traversal. Archive text is historical and searchable only in full view.

**From API4:** Replace `context_discovery search` with `context_search` using `results: "entities"`, `scope` instead of `kind`, and `selector` instead of `scope_project_id`. Drop `action`. For browsing, use `context_project list` (`include_done`) and `context_knowledge list` (`include_closed`) separately. There is no combined list cursor.

- Tighten hides/restores/retires topics; unhiding a reference/superseded topic does not promote lifecycle. Refs remain `context_link`'s responsibility.

## Maintaining current understanding

**Would the next session make a different decision?** Keep the reason in its topic. Put only the context needed to start safely in the Brief.

1. Find the old claim and related qualifications. Read current pinned sources. Literal search can miss related wording.
2. Check scope before merging. “Installed” and “active” describe different things. Qualify both; replace stale statements in place.
3. Verify the changed excerpts. Keep reasons, negation, uncertainty and who agreed to what. Ask about unresolved conflicts.

Source access doesn't authorize edits to another project or the knowledge library. Don't create a parallel index or prune by size.

**Migrated projects:** former findings seed the Brief. Consult the immutable archive for earlier decisions and references missing from current sources. Migration preserves history, not identical initial exposure, editorial quality or permission.

### Reconciliation and compaction

A document save preserves that document, not project-wide reconciliation. Use `context_session acknowledge` with `no_change` only when no unsaved consequential understanding remains, including after saves; `needs_approval` preserves an unresolved question, never approval. After compaction, load the current Brief/index and reopen relevant topics at current pins before acting.

### Write results

Show what changed, not what the caller submitted. For example, acknowledgement returns only `acknowledged: true` for both reasons, without the submitted explanation. `needs_approval` still records a question and may advance the owner revision; read before a subsequent edit. Project creates return generated `id` and `revision`, plus `dependency` when prerequisites exist; updates return `revision`, generated question/link IDs and applicable status/dependency effects (IDs/status, no titles). Matching key replay preserves addition IDs but may omit transition-only status and dependency effects; read the project for current state. Topic-state writes return `saved`, `revision` and `context_refreshed: false`. Displayed and structured write receipts agree; rich domain results stay internal. Knowledge/link accepted/current revisions and generated IDs are unchanged. In codemode, use returned IDs and revisions directly rather than printing whole results. Keep errors visible.

## Checkpoint ordering and consent

- **Accepted changes:** Only `title`, `outcome`, `status`, `depends_on`, `questions`, `external_links` and `approval_evidence`. Retired Project4 fields and `linear` reject before replay or destructuring, even when empty or matching an old digest.
- **Retry ordering:** Both adapters defer a matching latest key directly to core for exact digest/session replay before stale-revision checks, preview or UI (including question-cap replay). Fresh calls check revision before preview/approval. The latest checkpoint slot is not a project history ledger.
- **Consent:** Core repeats authorization inside the transaction. Pi passes real native session confirmation as an internal eighth checkpoint argument after signal; it never mutates caller changes/digest or fabricates user evidence. MCP needs explicit evidence for changed outcomes.

## External project links

External relationships remain metadata, not provider execution:

- Checkpoint `external_links` uses explicit add/update/remove, stable IDs, at most 30 entries, absolute credential-free HTTP(S) URLs and nonblank labels. Tracking requires whole/partial coverage; reference forbids coverage.
- Omitted scalars remain; observation replaces as a whole, null clears, and a changed canonical URL clears stale observations unless replaced. Missing `observed_at` means unknown freshness.
- No polling, status mapping or external write occurs. After uncertain remote effects inspect the remote system before retrying; a failed memory save never authorizes repeating a remote write.

## Explicit all-project cutover

Cutover requires separate operational authorization; it is not installation or an ordinary read. Source implementation/synthetic tests do not prove live adoption. Coordinate stopped/drained Pi/MCP/direct writers and in-flight hooks; do not auto-discover, interrupt, reload or replace live processes/database paths. If coordination is unavailable, cutover is blocked.

For an existing schema3/Project4 store, explicit Node.js 26+ commands are:

```sh
node src/core/cli/migrate-project-memory.ts inspect --root ROOT
node src/core/cli/migrate-project-memory.ts apply --root ROOT --backup ABSENT_OUTSIDE_STORE_FILE --apply
node src/core/cli/migrate-project-memory.ts verify --root ROOT --backup PREIMAGE_FILE
```

- **Inspect:** Existing-only/read-only.
- **Apply and preserve:** Exact current targets return `already_migrated` before reserving backup. Otherwise reserve a private absent backup, take a WAL-consistent preimage and compare logical fingerprints under the write lock before transformation. Every source owner gets revision + 1 without starting/changing status, deterministic Brief/archive IDs, exact source JSON archive, preserved topic metadata/order/pins/refs and protected knowledge/link/operation/history bytes. Ambiguous unassignable old body history is retained raw rather than guessed/deleted. No invented outcome approval.
- **Failure and recovery:** Failures before commit roll back; after uncertain or postcommit failure inspect, never blindly reapply/restore. After legitimate new writes the preimage is forensic, not stale rollback.
- **Verify and reconnect:** Verify preservation, reconnect supported clients and explicitly load fresh orientation.

The retained older `migrate-external-links.ts inspect/apply/verify` command is frozen schema2/Project3→schema3/Project4 offline conversion with the same explicit root/backup discipline. Chain it THEN the new schema3→4 command before current readers. It is not automatic migration, replay-only compatibility or a current runtime fallback. Schema1/JSON roots and PI_TODO_PATH are not resurrected.

## Module ownership

| Follow this operation                                    | Source inside `src/core/`                                                                                                           |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Validate a project, questions or an outcome change       | [State](projects/state.ts) · [Action fields](projects/inputs.ts)                                                                    |
| Commit a checkpoint or replay the latest key             | [Storage](projects/storage.ts) · [Database](shared/database.ts)                                                                     |
| Read pages or apply anchored edits within a transaction  | [Document API](projects/artifacts.ts) → [SQL documents](projects/documents.ts)                                                      |
| Load and display project memory                          | [Read views](projects/session.ts) → [Markdown](projects/brief.ts)                                                                   |
| Retrieve questions, search passages or change visibility | [Records](projects/records.ts) · [Search](projects/project-search.ts) · [Visibility](projects/tightening.ts)                        |
| Check prerequisite readiness, not permission             | [Dependency graph](projects/dependencies.ts)                                                                                        |
| Check fixed owner/document/current-version grants        | [Scoped readers](projects/delegation.ts) — existing store only; historical bytes don't satisfy stale grants                         |
| Discover entries or maintain knowledge and links         | [Discovery](discovery/discovery.ts) · [Knowledge](knowledge/library.ts) · [Links](links/links.ts)                                   |
| Change a shared tool contract                            | [Schemas](shared/schemas.ts) · [Operations](shared/operations.ts) · [Receipts](shared/receipts.ts) · [Guidance](shared/guidance.ts) |

Knowledge origins can name historical committed versions. Legacy codecs and [migration CLIs](cli/) run offline, never as runtime fallbacks.
