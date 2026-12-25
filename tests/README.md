# Testing pi-context

Start where a caller starts. Follow the request through real collaborators to the result and persisted state. Extend an existing scenario before adding a harness.

A library call or Pi SDK session can prove a contract without a live model. It can't prove every host UI or what an agent will decide.

## Run the checks

Use Node.js 26+ and the checkout's installed dependencies (`npm ci` from the repository root).

```sh
npm run check     # lint, formatting, typecheck, then available suites
npm test          # core + usage + Pi when the Pi SDK is available
npm run test:core # real SQLite library/storage scenarios
npm run test:pi   # Pi SDK discovery, tools, lifecycle, scoped-reader and skill-loading scenarios
npm run test:usage # real read-only CLI over synthetic Pi and Roam native stores
```

The runner finds a globally installed `@earendil-works/pi-coding-agent` or accepts its absolute package directory in `PI_TEST_PACKAGE_ROOT`:

```sh
PI_TEST_PACKAGE_ROOT="/absolute/path/to/@earendil-works/pi-coding-agent" npm run check
```

Without that SDK, `npm test` and `npm run check` visibly skip the Pi suites; `npm run test:pi` fails instead of silently skipping. Report which suites actually ran.

Tests create disposable stores, session files, and transcripts under temporary directories. Keep test targets explicit, close subprocesses and remove owned fixtures in `finally`, and never point a regression test at a user's database, journals, or installed configuration. Live host checks and external-service effects require their own authorization.

### API6 and repeated-compaction acceptance boundary

- **Tools:** Exercise the [seven current tools](../src/core/README.md#compatibility-and-activation). Reject mutation fields on reads. Check knowledge content pages (12,000 characters), list/history limits (50), retry before consent UI and fixed read-only grants. Retired names belong to analytics only.
- **Continuity:** The real `createAgentSession` journey uses a synthetic provider. It changes a rule in the Brief and topic, compacts twice with different summaries, reopens between cycles and reads the new pin. Saves leave reconciliation pending; truthful acknowledgement survives reopen.
- **Limits:** Keep failure, abort, split-turn, overflow, priority and deduplication coverage. This proves transport and persistence, not lossless recall or live adoption.

### Brief/index acceptance boundary

Extend the Pi SDK journeys for schema4/Project5 and orientation model 3:

- Check exact Brief text beyond 45,000 characters, reusable read targets, strict pins and receipt parity.
- The CLI SDK and Roam Code Mode exercise the same synthetic distillation fixture. Reconstruct pinned reads, compare protected counts and estimated versus applied footprints, and check stale proposals, retained data and current views. Inspect Roam's actual native transcript for no patch on unchanged memory, catalog-only updates on topic saves, Brief changes and complete post-compaction baselines. No live model is involved.
- Cover outcome consent, exact replay at the question cap, stale or retired calls without UI, old journal refresh and current-only grants.
- Distinguish legacy envelopes from current source attribution and unknown usage from zero. Seed imported data directly in synthetic schema 4 stores. Exercise current readers against read-only archives, historical version tokens and retained bytes.

## Choose the existing owner

| Contract                                                                   | Extend             | What should stay real                                                        |
| -------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------- |
| Project mutations, artifacts, history, references, prerequisites, rollback | `core/domain.mjs`  | Library entry points and SQLite transactions/readback                        |
| Knowledge maintenance, links, replay, unified discovery and paging         | `core/library.mjs` | Domain operations, receipt table, revisions, and downstream readers          |
| Store selection, unsupported roots and existing-only reads                 | `core/storage.mjs` | Filesystem and current-schema SQLite stores                                  |
| Extension discovery, scoped-reader composition and portable usage skill    | `pi/package.mjs`   | Real Pi extension/skill loaders, physical helper path and generated wrapper  |
| Pi tools, approvals, journal projection and lifecycle                      | `pi/projects.mjs`  | Real SDK loader/argument validation, extension handlers, library, and SQLite |
| Offline usage discovery, native accounting, pins and selected field pages  | `usage.mjs`        | Real CLI subprocesses and disposable synthetic Pi files, no live sources     |

The usage suite needs no installed Pi SDK. Run `npm run test:usage` or `node tests/run.mjs --usage`. `tests/usage.mjs` covers Pi pins, bounds, branches/windows, ancestry, calls and selected field reads. `tests/usage-roam.mjs` covers one conversation and pinned pages, repeated compaction heads, host-recorded nested calls, and read-only WAL/SHM with synthetic SQLite. Skill-loader checks establish packaging/path discovery, not automatic model activation; no live source crawl or paid model trial is part of these tests.

These suites own different boundaries. Do not repeat every domain permutation through the Pi adapter.

## Patterns to follow

### 1. Conversation → mutation → fresh readback

`pi/projects.mjs` exercises tool calls through the real Pi loader, validates arguments, commits changes and reads saved state through the core and SQLite. Extend its metadata, Brief and pinned-document journeys.

For a new behavior, extend that journey and assert the user-visible outcome through a subsequent read. Do not stop at “the handler returned success” or replace the library writer with a stub. A fresh read through the API—or a reopened client/process when restart continuity is the behavior under test—should expose a missing or incorrect write.

### 2. Rejection → unchanged state → legitimate recovery

Use a realistic bad action: a stale revision, missing approval, malformed request, or an out-of-scope document. Assert the rejection **and** unchanged persisted state. Where meaningful, follow it with the valid action so the test also catches an accidentally unusable recovery path.

For example, Pi tool scenarios verify acknowledgement and detach through real handlers. Core scenarios compare history/receipt counts around rejected mutations. Keep distinct authorization, wrong-session, cancellation, rollback, and partial-effect protections rather than collapsing them into one generic error assertion.

### 3. Accepted write → retry → same outcome

Exercise the actual operation twice with the same session/key/payload. Assert the replayed result and that revision/history/receipt counts did not grow. Then reuse the key with a changed payload and check rejection without another write.

`core/library.mjs` already tests accepted replay and agreement between adapter preflight and the write-time digest. Keep the real receipt lookup and transaction: mocking either would bypass the behavior this scenario protects.

### 4. Persisted session → restore → consumer behavior

Use the real Pi loader and existing lifecycle helpers to exercise restored selection, delivered notes, drift, or compaction. Assert the messages the consumer receives and the saved journal entries—not just that a registration callback ran. Keep the distinction between proposed and committed entries, especially for preservation deduplication and prompt anchors.

Pi tests control UI responses, context usage, and host events to make these scenarios deterministic. Those controlled host surfaces do not prove scheduling or usability in a running TUI; retain actual `SessionManager` restoration scenarios where persistence is the contract.

## Keep the proof useful

- **Mock external effects, not the behavior being proved.** UI choices, clocks, and genuinely external responses may be controlled; internal validation, orchestration, writes, and downstream decisions should execute when the scenario claims to cover them. External-link scenarios exercise metadata checkpoints and assert no provider dispatch, rather than mocking a provider executor that no longer exists.
- **Make the regression concrete.** Name the plausible wrong behavior that would fail an assertion. Check returned results, persisted state, and subsequent consumers rather than helper-call counts, source text, or private function layout.
- **Add coverage only for a distinct gap.** A small focused test is useful when complex logic has a meaningful outcome the workflow scenarios miss; it is not required for every helper or refactor. Preserve existing security, rollback, compatibility, and retry protection before consolidating tests.
- **Keep fixtures minimal and synthetic.** Prefer API-created state. Direct SQLite setup is appropriate for a controlled unsupported/corrupt starting state, but label that injection and let the real operation decide the outcome.
- **Report the test delta.** Say which behavior was added, retained, consolidated, or removed and which boundaries were controlled. Do not claim a full-host or live integration result from a narrower automated scenario.
