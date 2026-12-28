# Project memory in Pi Roam

Roam and Pi CLI share projects, Briefs and topics. A creation or edit from either is visible to the other on the next read. Changing the attachment changes only the session. Use Pi CLI to initialize the store, make protected project changes and manage reusable knowledge.

Install the repository root, not `src/roam/`. The plugin is on by default, but installation alone does not grant sessions access to project memory. Roam's server reads the existing CLI store (`CONTEXT_STORE_PATH`, otherwise `~/.local/share/context/context.sqlite`). The server and your shell may have different environments. Confirm they point to the intended store before granting access.

## Enable once, attach per session

1. As a workspace or session admin, open **⋯ → Settings → + New here** and add **Project memory**. Confirm reads and Brief/topic edits across **all local projects**, and creation in the same local store. Choose a narrow workspace if other sessions shouldn't have access.
2. Each session that inherits the setting starts unattached. Ask its main agent to find a project, attach it and summarize its Brief. No separate setup is required in shared sessions.
3. Use Roam's **Disable here** to stop inheriting access. A local override starts with no selection. Detaching clears the selection, not the right to discover or attach another project.

Existing settings keep their attachments and current access: read-only stays read-only, and prior Brief/topic maintenance does not include creating projects. A human admin can confirm the combined access once where the setting was added, not at an inheriting session. It then applies to every session using that setting.

Roam decides access. The setting uses Roam's agent grants and the machine permission for **This device**, where the store lives. Adding a viewer does not disable memory. People who can read a session can see its recorded results; people who can send requests can ask its agent to read, edit or create projects within the setting's grants. Revocation stops new requests, not access to earlier messages.

## Composer indicator

With Roam’s **Configure** permission, the main conversation’s composer shows a read-only **Context:** label between **+** and **Send**. It shows the project title or **None attached**. Hover to read a truncated title. Ask the agent to attach, switch or detach a project.

## Tools

The main conversation gets these Code Mode tools under `seongju__pi_context__memory`:

- `project({ query })` finds titles and goals. It never attaches.
- `create_project` takes only a title and outcome and is available after combined consent. Search first, present plausible matches and ask if ambiguous. Create only at the user's explicit request, never based on the working folder. Creation saves an initial Brief and returns the ID and revision; it does not start work or attach. Attach separately by ID if asked, after reconciling any pending work on the selected project. If creation may have committed, search before retrying.
- `session({ action: "attach", id })` selects an exact project. `status`, `refresh` and `detach` take no ID. When attached, `status` returns `selected` (the project ID) and the current `revision`. It fails if the attached project or store is unavailable, but you can still detach. When detached, status reports `selected: null` without looking up a revision.
- `search({ query })` locates distinctive literal wording in the selected project and direct sources. Hidden topics are excluded, even when the selected project references them. For a hit with `artifact_id`, `version` and `offset`, call `document({ id: artifact_id, version, offset, limit })` with a small explicit `limit`. Only selected-owner document hits carry those fields; offset 0 can indicate a metadata match. Continue the search with `cursor: next_cursor`.
- `document({ id })` reads a selected-project document by artifact ID. Pages are capped at 12,000 characters. For `offset > 0`, pass the returned `version`; continue with `offset: next_offset`. For line anchors, pass `id`, `version`, `start_line` and `end_line` instead. Use `total_lines` to bound the range and `next_line` to continue a truncated range. Don't request parallel ranges before you know the document length.
- `distill({ action: "inspect" })` measures the attached project's rendered orientation. It returns the project/revision, Brief pin, up to 12 optional owner-topic descriptors ranked by rendered index characters, and counts of protected index entries. Topic bodies are not scanned or returned. This read tool also works with legacy read-only access.
- `maintain` appears after consent. Both actions require the attached `project` ID and its `revision`; get both from `session({ action: "status" })` without rediscovering the project. Use `action: "save"` to create a topic or change a Brief or topic. Existing documents also need `artifact_id` and `expected_version`. Replace the body or pass `body_edits` using the returned `line:hash` anchors. Use `action: "set_context_state"` with a `reason` and topic IDs in `hide`, `restore` or `retire` to change visibility. Archives stay read-only.

Roam never initializes or migrates the project store. Each edit checks the project revision inside the SQLite write transaction. A competing CLI edit means you must read again and reconcile changes. If the save response is lost or a later read fails, the save may already have committed. Check status and read the document to verify before retrying.

The selection lives in the session, not in the shared setting or SQLite store. Before a model request, the worker reads one current SQLite snapshot and presents it in three native sections: project identity and guidance, the selected Brief with its own document pin, and the changing catalog (owner revision, questions, topics, relationships, grounding and any review cue). A topic save normally changes only the catalog; Roam records that patch without repeating the unchanged Brief. Compaction still gets a fresh baseline with all three sections. Each section repeats the owner ID and evidence caveat so a patch makes sense on its own. This costs a little more on a full load and does not eliminate database reads or promise provider cache savings.

Switching to an unavailable project leaves the previous selection intact. If the current store becomes unavailable, Roam clears the old Brief and catalog and shows only a warning. Losing access or detaching removes the current memory sections; neither erases past messages.

Roam uses compact JSON for metadata in the injected orientation. When factoring repeated metadata makes the orientation smaller, the index declares document defaults once; explicit fields override them. The same legend maps each selected-owner catalog descriptor's literal `artifact_id` and `version` to the native `document` call's `id` and `version`. The Brief keeps an explicit read hint independent of the catalog. Foreign descriptors do not get a read hint. In the selected owner's `context_refs`, a `from_document` link points to a numbered index entry for fields already shown there. Other references remain in full and in order. This changes only the rendering: saved prose, metadata values, literal pins, raw tool results and tool inputs stay unchanged. [Pi CLI uses the same compact presentation](../pi/README.md#readable-briefs-and-saved-boundary-compatibility) with its own read syntax and access. Topic bodies stay on demand.

## Review and distill project memory

When the compact orientation reaches **48,000 characters** (four 12,000-character document pages) or more, Roam adds a review cue outside the saved content. This is not a quota. Nothing is truncated or edited, and the cue does not grant maintenance access.

1. **Inspect and read the evidence.** Use `distill` with `action: "inspect"`, then use `document` with the returned pins and `search` for focused passages. Index size helps locate the cost, not decide what to cut. Required owner topics cannot be moved on demand; external topics and archives are not cleanup targets.
2. **Propose exact changes.** Show the before and after lesson or decision, why the change helps, and what scope and uncertainty remain. Hiding removes the topic from the active index and ordinary Roam search in this project and in projects that reference it. Before hiding, keep its full artifact ID in the discoverable Brief so the topic can still be opened directly. A recorded version identifies the evidence reviewed, not necessarily the current version; it can go stale. Do not cut by age or size alone.
3. **Preview and ask.** Call `distill` with `action: "preview"`, the inspected `project` and `revision`, and up to 12 `changes`, each with `artifact_id` and `expected_version`. Combine `replace_brief` (provide `body`), `shorten_description` (provide `description`) and `on_demand` (optional indexed owner topics only), at most one change per artifact. Show the estimated savings and ask for explicit approval of the specific cleanup. Preview reports counts, not draft text, and never applies changes. As with any Code Mode call, the draft is still part of the tool arguments and may appear in session history or validation errors.
4. **Apply separately, if authorized.** Use `maintain` only after approval and when available. Verify the current pins, then check receipts and read back each change before proceeding. Stop on drift or a partial save; reconcile what actually committed before proposing any follow-up.

Footprints count JavaScript string characters, not tokens. They sum the three orientation section bodies, separate the review cue, and exclude worker guidance and Roam's surrounding section tags. They describe the full orientation, not the characters sent in a typical patch. Preview estimates only the currently attached project's orientation, not effects in referencing projects. It re-renders the numbered index and retains context references, keeping unrelated content and revision/version metadata fixed. It does not judge the proposal, predict later edits or authorize them. Savings can be negative.

## Verification

`npm run check:roam` needs Node 26.15.1+ and the optional `@earendil-works/pi-roam` peer (tested with 1.10.0). For an unpacked release, use a disposable copy of this repository after `npm ci`. Set `ROAM` to the absolute path of the **released package** containing `dist/`, not a source checkout. Use its matching Node on `PATH`. The example assumes the release ships React and its types alongside the scoped Roam package.

```sh
mkdir -p node_modules/@earendil-works
ln -s "$ROAM" node_modules/@earendil-works/pi-roam
ln -s "$ROAM/dist/pi-roam.js" node_modules/.bin/pi-roam
ln -s "$ROAM/../../react" node_modules/react
ln -s "$ROAM/../../@types/react" node_modules/@types/react
npm run check:roam
```

Tests use disposable SQLite files and faux models. They check consent upgrades, cross-adapter edits, native section patches versus full baselines after conversation compaction, and projected versus rendered memory footprints. They do not test how a real model judges a proposal.
