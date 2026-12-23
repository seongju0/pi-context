# Project memory in Pi Roam

Roam and Pi CLI share Briefs and topics. An edit from either is visible to the other on the next read. Changing the attachment changes only the session. Use Pi CLI for project creation, protected project changes and reusable knowledge.

Install the repository root, not `src/roam/`. The plugin is on by default, but installation alone does not grant sessions access to project memory. Roam's server reads the existing CLI store (`CONTEXT_STORE_PATH`, otherwise `~/.local/share/context/context.sqlite`). The server and your shell may have different environments. Confirm they point to the intended store before granting access.

## Enable once, attach per session

1. As a workspace or session admin, open **⋯ → Settings → + New here** and add **Project memory**. Confirm read and maintenance access to **all local projects**. Choose a narrow workspace if other sessions shouldn't have access.
2. Each session that inherits the setting starts unattached. Ask its main agent to find a project, attach it and summarize its Brief. No separate setup is required in shared sessions.
3. Use Roam's **Disable here** to stop inheriting access. A local override starts with no selection. Detaching clears the selection, not the right to discover or attach another project.

**Upgrading:** A setting created before maintenance was available keeps its existing reads and attachments. A human admin must confirm maintenance once in Settings where it was added, not at an inheriting session. That confirmation applies to all sessions using this setting. New settings always require combined consent.

Roam decides access. The setting uses Roam's agent grants and the machine permission for **This device**, where the store lives. Adding a viewer does not disable memory. People who can read a session can see its recorded results; people who can send requests can ask its agent to retrieve or edit other projects. Revocation stops new requests, not access to earlier messages.

## Composer indicator

With Roam’s **Configure** permission, the main conversation’s composer shows a read-only **Context:** label between **+** and **Send**. It shows the project title or **None attached**. Hover to read a truncated title. Ask the agent to attach, switch or detach a project.

## Tools

The main conversation gets these Code Mode tools under `seongju__pi_context__memory`:

- `project({ query })` finds titles and goals. It never attaches.
- `session({ action: "attach", id })` selects an exact project. `status`, `refresh` and `detach` take no ID.
- `search({ query })` returns passages in the selected project and direct sources. Continue with `cursor: next_cursor`.
- `document({ id })` reads a selected-project document by artifact ID. Continue with `version` and `offset: next_offset`. For line anchors, pass `id`, `version`, `start_line` and `end_line` instead.
- `maintain` appears after consent. Both actions require the attached `project` ID and its `revision`. Use `action: "save"` to create a topic or change a Brief or topic. Existing documents also need `artifact_id` and `expected_version`. Replace the body or pass `body_edits` using the returned `line:hash` anchors. Use `action: "set_context_state"` with a `reason` and topic IDs in `hide`, `restore` or `retire` to change visibility. Archives stay read-only.

Roam never initializes the store. Each edit checks the project revision inside the SQLite write transaction. A competing CLI edit means you must read again and reconcile changes. If a response is lost, verify the current project and document before retrying: a commit can survive an interrupted session.

The selection lives in the session, not in the shared setting or SQLite store. Requests read the current Brief, direct grounding and topic index from the existing database. Switching to an unavailable project leaves the previous selection intact. An unavailable current store yields a warning instead of an old Brief.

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

Tests use disposable SQLite files and faux models. They check consent upgrades, cross-adapter edits and the model's prompt after a committed compaction, not whether a real model continues work.
